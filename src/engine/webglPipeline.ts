/**
 * KROMA // LABS — real-time WebGL2 grading pipeline.
 *
 * Pass layout per frame:
 *   source (RGBA8 + mips) ──► downscale ──► gaussian H/V ×2 ──► u_blur (local-contrast base)
 *   source + u_blur + curve LUT (1D) + cube LUT (3D) ──► grade shader ──► canvas | FBO
 *
 * The blur base only depends on the source, so for stills it is rebuilt once
 * per image; slider drags only re-run the single grade pass (≈1 draw call).
 */
import { BLUR_FRAG, GAMUT_FRAG, GRADE_FRAG, VERT } from "./shaders";
import { bakeCurveTexture, CURVE_RES } from "./curve";
import { HSL_CHANNELS, type GradeParams, defaultParams } from "./params";
import type { CubeLut } from "./cubeLut";

export type EngineSource = TexImageSource;

export interface ViewState {
  split: number; // <0 disabled
  peek: boolean;
  showMask: boolean;
}

export interface Histogram {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  l: Uint32Array;
  max: number;
  clipLow: number; // fraction of pixels crushed
  clipHigh: number; // fraction of pixels blown
}

interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

const HUE_CENTERS = HSL_CHANNELS.map((c) => c.hue);
const HUE_WIDTHS = HUE_CENTERS.map((h, i) => {
  const prev = HUE_CENTERS[(i + 7) % 8];
  const next = HUE_CENTERS[(i + 1) % 8];
  const gapPrev = (h - prev + 360) % 360;
  const gapNext = (next - h + 360) % 360;
  return ((gapPrev + gapNext) / 2) * 1.15;
});

export const PREVIEW_MAX_EDGE = 2560;

export class GradingEngine {
  readonly gl: WebGL2RenderingContext;
  readonly canvas: HTMLCanvasElement;
  readonly maxTexture: number;

  private gradeProg: WebGLProgram;
  private blurProg: WebGLProgram;
  private gamutProg: WebGLProgram;
  private p3Tex: WebGLTexture;
  private gamutFbo: WebGLFramebuffer;
  /** Colour space of the current source ("p3" sources are gamut-mapped on upload). */
  sourceGamut: "srgb" | "p3" = "srgb";
  private vao: WebGLVertexArrayObject;
  private uniforms = new Map<string, WebGLUniformLocation | null>();

  private srcTex: WebGLTexture;
  private curveTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private blurA: Target | null = null;
  private blurB: Target | null = null;

  private floatRT: boolean;
  srcW = 0;
  srcH = 0;
  private params: GradeParams = defaultParams();
  private lutSize = 2;
  private hasLut = false;
  private view: ViewState = { split: -1, peek: false, showMask: false };
  private seed = Math.random() * 100;
  lost = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL2 is not available in this browser");
    this.gl = gl;
    // Strict sRGB working space: the browser converts P3 / wide-gamut sources
    // to sRGB on upload, so what you grade is what Instagram will display.
    try {
      (gl as unknown as { unpackColorSpace: string }).unpackColorSpace = "srgb";
      (gl as unknown as { drawingBufferColorSpace: string }).drawingBufferColorSpace = "srgb";
    } catch {
      /* older browsers: sRGB is already the default */
    }
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    this.maxTexture = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, 16384);
    this.floatRT = !!gl.getExtension("EXT_color_buffer_float");

    this.gradeProg = this.program(VERT, GRADE_FRAG);
    this.blurProg = this.program(VERT, BLUR_FRAG);
    this.gamutProg = this.program(VERT, GAMUT_FRAG);

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    for (const prog of [this.gradeProg, this.blurProg, this.gamutProg]) {
      const loc = gl.getAttribLocation(prog, "a_pos");
      if (loc >= 0) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      }
    }

    this.srcTex = gl.createTexture()!;
    this.p3Tex = gl.createTexture()!;
    this.gamutFbo = gl.createFramebuffer()!;
    this.curveTex = gl.createTexture()!;
    this.lutTex = gl.createTexture()!;
    this.uploadCurves();
    this.uploadLutData(2, new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1]));
    this.hasLut = false;

    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
    });
  }

  // ---------------------------------------------------------------- setup --
  private program(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(`Shader compile failed: ${gl.getShaderInfoLog(s)}`);
      }
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, "a_pos");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`Program link failed: ${gl.getProgramInfoLog(p)}`);
    }
    return p;
  }

  private u(prog: WebGLProgram, name: string) {
    const key = `${prog === this.gradeProg ? "g" : "b"}:${name}`;
    if (!this.uniforms.has(key)) this.uniforms.set(key, this.gl.getUniformLocation(prog, name));
    return this.uniforms.get(key)!;
  }

  private target(w: number, h: number, existing: Target | null, float = false): Target {
    const gl = this.gl;
    if (existing && existing.w === w && existing.h === h) return existing;
    if (existing) {
      gl.deleteTexture(existing.tex);
      gl.deleteFramebuffer(existing.fbo);
    }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (float && this.floatRT) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h };
  }

  // --------------------------------------------------------------- source --
  /** Upload a new still/video frame. `w`/`h` are the intrinsic pixel dims. */
  setSource(src: EngineSource, w: number, h: number) {
    const gl = this.gl;
    this.srcW = w;
    this.srcH = h;
    const p3 = typeof HTMLCanvasElement !== "undefined" && src instanceof HTMLCanvasElement && src.dataset.kromaGamut === "p3";
    this.sourceGamut = p3 ? "p3" : "srgb";
    if (p3) {
      this.uploadP3(src, w, h);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    }
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.buildBlur();
  }

  /**
   * Wide-gamut path: upload the P3 values untouched, then run the perceptual
   * P3 → sRGB gamut-mapping pass into the working texture.
   */
  private uploadP3(src: HTMLCanvasElement, w: number, h: number) {
    const gl = this.gl;
    const cs = gl as unknown as { unpackColorSpace?: string };
    let tagged = false;
    try {
      cs.unpackColorSpace = "display-p3";
      tagged = cs.unpackColorSpace === "display-p3";
    } catch {
      tagged = false;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.p3Tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    try {
      cs.unpackColorSpace = "srgb";
    } catch {
      /* noop */
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    if (!tagged) {
      // Browser can't hand us raw P3 values: it already converted (clipped) to sRGB.
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      this.sourceGamut = "srgb";
      return;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.gamutFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.srcTex, 0);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.gamutProg);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.p3Tex);
    gl.uniform1i(gl.getUniformLocation(this.gamutProg, "u_src"), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // Free the P3 staging memory.
    gl.bindTexture(gl.TEXTURE_2D, this.p3Tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  get hasSource() {
    return this.srcW > 0;
  }

  /** Large-radius gaussian base used by clarity & dehaze. */
  private buildBlur() {
    const gl = this.gl;
    const bw = Math.max(8, Math.round(this.srcW / 6));
    const bh = Math.max(8, Math.round(this.srcH / 6));
    this.blurA = this.target(bw, bh, this.blurA);
    this.blurB = this.target(bw, bh, this.blurB);
    gl.useProgram(this.blurProg);
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, bw, bh);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.u(this.blurProg, "u_src"), 0);

    const pass = (from: WebGLTexture, to: Target, dx: number, dy: number) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
      gl.bindTexture(gl.TEXTURE_2D, from);
      gl.uniform2f(this.u(this.blurProg, "u_dir"), dx, dy);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    // Downscale (mip-filtered) into A, then 2× separable blur.
    pass(this.srcTex, this.blurA, 0, 0);
    for (let i = 0; i < 2; i++) {
      const r = 1 + i * 1.5;
      pass(this.blurA.tex, this.blurB, r / bw, 0);
      pass(this.blurB.tex, this.blurA, 0, r / bh);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // --------------------------------------------------------------- params --
  setParams(p: GradeParams) {
    const curvesChanged = JSON.stringify(p.curves) !== JSON.stringify(this.params.curves);
    this.params = p;
    if (curvesChanged) this.uploadCurves();
  }

  setView(v: Partial<ViewState>) {
    this.view = { ...this.view, ...v };
  }

  private uploadCurves() {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, CURVE_RES, 1, 0, gl.RGBA, gl.FLOAT, bakeCurveTexture(this.params.curves));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private uploadLutData(size: number, data: Float32Array) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, size, size, size, 0, gl.RGB, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    this.lutSize = size;
  }

  setLut(lut: CubeLut | null) {
    if (!lut) {
      this.hasLut = false;
      return;
    }
    this.uploadLutData(lut.size, lut.data);
    this.hasLut = true;
  }

  // --------------------------------------------------------------- render --
  private draw(target: Target | null, w: number, h: number, opts: { pointOnly?: boolean; grainRes?: [number, number]; plain?: boolean } = {}) {
    const gl = this.gl;
    const p = this.params;
    const prog = this.gradeProg;
    const u = (n: string) => this.u(prog, n);
    gl.useProgram(prog);
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, w, h);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(u("u_image"), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.blurA?.tex ?? this.srcTex);
    gl.uniform1i(u("u_blur"), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.uniform1i(u("u_curve"), 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.uniform1i(u("u_lut"), 3);

    // Detail kernels sample at the *output* pixel pitch so sharpening reads
    // the same at preview and export scale.
    gl.uniform2f(u("u_texel"), 1 / w, 1 / h);
    const gr = opts.grainRes ?? [w, h];
    gl.uniform2f(u("u_grainRes"), gr[0], gr[1]);
    gl.uniform1f(u("u_seed"), this.seed);

    gl.uniform1f(u("u_exposure"), p.exposure);
    gl.uniform1f(u("u_contrast"), p.contrast / 100);
    gl.uniform1f(u("u_highlights"), p.highlights / 100);
    gl.uniform1f(u("u_shadows"), p.shadows / 100);
    gl.uniform1f(u("u_whites"), p.whites / 100);
    gl.uniform1f(u("u_blacks"), p.blacks / 100);
    gl.uniform1f(u("u_temp"), p.temperature / 100);
    gl.uniform1f(u("u_tint"), p.tint / 100);
    gl.uniform1f(u("u_vibrance"), p.vibrance / 100);
    gl.uniform1f(u("u_saturation"), p.saturation / 100);

    const hsl = new Float32Array(24);
    HSL_CHANNELS.forEach((c, i) => {
      const b = p.hsl[c.key];
      hsl[i * 3] = b.h / 100;
      hsl[i * 3 + 1] = b.s / 100;
      hsl[i * 3 + 2] = b.l / 100;
    });
    gl.uniform3fv(u("u_hsl"), hsl);
    gl.uniform1fv(u("u_hueCenter"), HUE_CENTERS);
    gl.uniform1fv(u("u_hueWidth"), HUE_WIDTHS);

    gl.uniform1f(u("u_sharpen"), p.sharpen / 150);
    gl.uniform1f(u("u_sharpenMask"), p.sharpenMask / 100);
    gl.uniform1f(u("u_clarity"), p.clarity / 100);
    gl.uniform1f(u("u_texture"), p.texture / 100);
    gl.uniform1f(u("u_dehaze"), p.dehaze / 100);
    gl.uniform1f(u("u_vignette"), p.vignette / 100);
    gl.uniform1f(u("u_grain"), p.grain / 100);
    gl.uniform1f(u("u_grainSize"), p.grainSize / 100);

    gl.uniform1i(u("u_hasLut"), this.hasLut ? 1 : 0);
    gl.uniform1f(u("u_lutSize"), this.lutSize);
    gl.uniform1f(u("u_lutMix"), p.lutMix / 100);

    const live = !target && !opts.plain;
    gl.uniform1i(u("u_showMask"), live && this.view.showMask ? 1 : 0);
    gl.uniform1i(u("u_peek"), live && this.view.peek ? 1 : 0);
    gl.uniform1f(u("u_split"), live ? this.view.split : -1);
    gl.uniform1i(u("u_pointOnly"), opts.pointOnly ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Size of the on-screen preview backbuffer for the current source. */
  previewSize(): [number, number] {
    const s = Math.min(1, PREVIEW_MAX_EDGE / Math.max(this.srcW, this.srcH, 1));
    return [Math.max(1, Math.round(this.srcW * s)), Math.max(1, Math.round(this.srcH * s))];
  }

  render() {
    if (!this.hasSource || this.lost) return;
    const [w, h] = this.previewSize();
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.draw(null, w, h);
  }

  private readTarget(t: Target): ImageData {
    const gl = this.gl;
    const { w, h } = t;
    const buf = new Uint8ClampedArray(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // GL rows are bottom-up; ImageData is top-down.
    const row = w * 4;
    const tmp = new Uint8ClampedArray(row);
    for (let y = 0; y < h >> 1; y++) {
      const a = y * row;
      const b = (h - 1 - y) * row;
      tmp.set(buf.subarray(a, a + row));
      buf.copyWithin(a, b, b + row);
      buf.set(tmp, b);
    }
    return new ImageData(buf, w, h);
  }

  /**
   * Render the graded image at an arbitrary resolution (export / thumbnails).
   * `grainRes` lets the caller pin grain size to the *final* delivery pixels.
   */
  renderToImageData(w: number, h: number, opts: { grainRes?: [number, number]; params?: GradeParams } = {}): ImageData {
    const maxRb = this.gl.getParameter(this.gl.MAX_RENDERBUFFER_SIZE) as number;
    const s = Math.min(1, maxRb / Math.max(w, h));
    w = Math.max(1, Math.floor(w * s));
    h = Math.max(1, Math.floor(h * s));
    const prev = this.params;
    if (opts.params) this.setParams(opts.params);
    const t = this.target(w, h, null);
    this.draw(t, w, h, { grainRes: opts.grainRes, plain: true });
    const img = this.readTarget(t);
    this.gl.deleteTexture(t.tex);
    this.gl.deleteFramebuffer(t.fbo);
    if (opts.params) this.setParams(prev);
    return img;
  }

  /** Histogram of the *graded* output, sampled from a 256px proxy. */
  histogram(): { hist: Histogram; proxy: ImageData } | null {
    if (!this.hasSource) return null;
    const s = 256 / Math.max(this.srcW, this.srcH);
    const w = Math.max(1, Math.round(this.srcW * s));
    const h = Math.max(1, Math.round(this.srcH * s));
    const proxy = this.renderToImageData(w, h, { grainRes: this.previewSize() });
    const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256);
    const d = proxy.data;
    let lo = 0, hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      r[d[i]]++;
      g[d[i + 1]]++;
      b[d[i + 2]]++;
      const lum = Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
      l[lum]++;
      if (d[i] <= 1 && d[i + 1] <= 1 && d[i + 2] <= 1) lo++;
      if (d[i] >= 254 || d[i + 1] >= 254 || d[i + 2] >= 254) hi++;
    }
    let max = 1;
    for (let i = 2; i < 254; i++) max = Math.max(max, r[i], g[i], b[i]);
    const n = d.length / 4;
    return { hist: { r, g, b, l, max, clipLow: lo / n, clipHigh: hi / n }, proxy };
  }

  /**
   * Bake every colour (non-spatial) operation into a 3D LUT. The video path
   * hands this to ffmpeg `lut3d`, so exported footage matches the preview grade.
   */
  bakeLut(size = 33): CubeLut {
    const gl = this.gl;
    const w = size * size;
    const h = size;
    const identity = new Float32Array(w * h * 4);
    for (let b = 0; b < size; b++)
      for (let g = 0; g < size; g++)
        for (let r = 0; r < size; r++) {
          const i = (g * w + b * size + r) * 4;
          identity[i] = r / (size - 1);
          identity[i + 1] = g / (size - 1);
          identity[i + 2] = b / (size - 1);
          identity[i + 3] = 1;
        }
    const idTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, idTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, identity);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    const savedSrc = this.srcTex;
    this.srcTex = idTex;
    const t = this.target(w, h, null, true);
    this.draw(t, w, h, { pointOnly: true, plain: true });
    this.srcTex = savedSrc;

    const out = new Float32Array(size * size * size * 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    if (this.floatRT) {
      const px = new Float32Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, px);
      for (let b = 0; b < size; b++)
        for (let g = 0; g < size; g++)
          for (let r = 0; r < size; r++) {
            const i = (g * w + b * size + r) * 4;
            const o = ((b * size + g) * size + r) * 3;
            out[o] = px[i];
            out[o + 1] = px[i + 1];
            out[o + 2] = px[i + 2];
          }
    } else {
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      for (let b = 0; b < size; b++)
        for (let g = 0; g < size; g++)
          for (let r = 0; r < size; r++) {
            const i = (g * w + b * size + r) * 4;
            const o = ((b * size + g) * size + r) * 3;
            out[o] = px[i] / 255;
            out[o + 1] = px[i + 1] / 255;
            out[o + 2] = px[i + 2] / 255;
          }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteTexture(t.tex);
    gl.deleteFramebuffer(t.fbo);
    gl.deleteTexture(idTex);
    return { title: "KROMA Baked Grade", size, data: out };
  }

  dispose() {
    const gl = this.gl;
    gl.deleteTexture(this.srcTex);
    gl.deleteTexture(this.curveTex);
    gl.deleteTexture(this.lutTex);
    gl.deleteTexture(this.p3Tex);
    gl.deleteFramebuffer(this.gamutFbo);
    gl.deleteProgram(this.gamutProg);
    for (const t of [this.blurA, this.blurB]) {
      if (t) {
        gl.deleteTexture(t.tex);
        gl.deleteFramebuffer(t.fbo);
      }
    }
    gl.deleteProgram(this.gradeProg);
    gl.deleteProgram(this.blurProg);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
