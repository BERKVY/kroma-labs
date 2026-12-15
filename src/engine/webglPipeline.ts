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
import { BLUR_FRAG, BRIGHT_FRAG, DENOISE_FRAG, GAMUT_FRAG, GRADE_FRAG, HEALPREP_FRAG, VERT } from "./shaders";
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

/** Long edge of the halation / bloom working buffers (resolution-independent glow). */
const HALO_EDGE = 512;

/** Source statistics driving Magic Polish (computed from a 128px proxy). */
/** sRGB byte → linear^6, for the Minkowski mean in the cast estimate. */
const SRGB_LIN6 = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) ** 6;
});

interface SourceStats {
  p25: number;
  p50: number;
  p98: number;
  clip: number;
  sat: number;
  castR: number; // linear gains that make the average light neutral (green = 1)
  castB: number;
}

/** Crop-to-fill scale for a rotation of `rad` on an image of aspect `a` (w/h). */
export function straightenZoom(rad: number, aspect: number): number {
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return c + Math.max(aspect, 1 / Math.max(aspect, 1e-6)) * s;
}

/** RGB + luma histogram with clip fractions (shared by the GPU and 2D-fallback paths). */
export function computeHistogram(img: ImageData): Histogram {
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256);
  const d = img.data;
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
  const n = Math.max(1, d.length / 4);
  return { r, g, b, l, max, clipLow: lo / n, clipHigh: hi / n };
}

export class GradingEngine {
  readonly gl: WebGL2RenderingContext;
  readonly canvas: HTMLCanvasElement;
  maxTexture = 4096;

  private gradeProg!: WebGLProgram;
  private blurProg!: WebGLProgram;
  private gamutProg!: WebGLProgram;
  private denoiseProg!: WebGLProgram;
  private brightProg!: WebGLProgram;
  private healProg!: WebGLProgram;
  private p3Tex!: WebGLTexture;
  private gamutFbo!: WebGLFramebuffer;
  /** Colour space of the current source ("p3" sources are gamut-mapped on upload). */
  sourceGamut: "srgb" | "p3" = "srgb";
  private vao!: WebGLVertexArrayObject;
  private uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();

  private srcTex!: WebGLTexture;
  private curveTex!: WebGLTexture;
  private lutTex!: WebGLTexture;
  private blurA: Target | null = null;
  private blurB: Target | null = null;

  // Labs caches. Every one is rebuilt lazily, keyed by the source generation
  // (bumped on every upload) and the params it depends on.
  private sourceGen = 0;
  private videoFrame = false;
  private blurS: Target | null = null; // small-radius base (polish micro-contrast)
  private blurS2: Target | null = null;
  private blurSGen = -1;
  private haloA: Target | null = null; // halation (bright-pass + blur)
  private haloB: Target | null = null; // ping-pong
  private haloC: Target | null = null; // wider bloom
  private haloKey = "";
  private denoiseT: Target | null = null; // denoised working texture (mipmapped)
  private denoiseKey = "";
  private statsT: Target | null = null;
  private stats: SourceStats | null = null;
  private statsGen = -1;
  private maskTex!: WebGLTexture;
  private brushMask: TexImageSource | null = null;
  private maskVersion = 0;
  private healT: Target | null = null; // pull-push inpaint pyramid for spot heal
  private healKey = "";

  private floatRT = false;
  srcW = 0;
  srcH = 0;
  /** Pixel size of the uploaded texture (≤ maxTexture; may be below srcW/srcH). */
  texW = 0;
  texH = 0;
  private params: GradeParams = defaultParams();
  private lutSize = 2;
  private hasLut = false;
  private lut: CubeLut | null = null;
  private source: { el: EngineSource; w: number; h: number } | null = null;
  private view: ViewState = { split: -1, peek: false, showMask: false };
  private seed = Math.random() * 100;
  lost = false;
  /** Called when the GPU drops the context (driver reset, sleep, GPU-process crash). */
  onLost: (() => void) | null = null;
  /** Called once every GL resource and the last source were rebuilt after a loss. */
  onRestored: (() => void) | null = null;
  private readonly handleLost = (e: Event) => {
    e.preventDefault(); // tells the browser we can restore
    this.lost = true;
    this.onLost?.();
  };
  private readonly handleRestored = () => {
    try {
      this.init();
      this.lost = false;
      const last = this.source;
      this.source = null; // force the full (verified, gamut-mapped) upload path
      if (last) this.setSource(last.el, last.w, last.h);
      this.onRestored?.();
    } catch {
      this.lost = true;
    }
  };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL2 is not available in this browser");
    if (gl.isContextLost()) throw new Error("The GPU context for this canvas was lost");
    this.gl = gl;
    this.init();
    canvas.addEventListener("webglcontextlost", this.handleLost);
    canvas.addEventListener("webglcontextrestored", this.handleRestored);
  }

  /** (Re)create every GL object. Runs at construction and after a context restore. */
  private init() {
    const gl = this.gl;
    // Strict sRGB working space: the browser converts wide-gamut sources to
    // sRGB on upload, except P3 canvases which take the gamut-mapping pass.
    try {
      (gl as unknown as { unpackColorSpace: string }).unpackColorSpace = "srgb";
      (gl as unknown as { drawingBufferColorSpace: string }).drawingBufferColorSpace = "srgb";
    } catch {
      /* older browsers: sRGB is already the default */
    }
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    this.maxTexture = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, 16384);
    this.floatRT = !!gl.getExtension("EXT_color_buffer_float");
    this.uniforms.clear();
    this.blurA = null;
    this.blurB = null;
    // Old GL handles are dead after a context loss: drop every cache.
    this.blurS = this.blurS2 = null;
    this.haloA = this.haloB = this.haloC = null;
    this.denoiseT = null;
    this.statsT = null;
    this.healT = null;
    this.blurSGen = this.statsGen = -1;
    this.haloKey = this.denoiseKey = this.healKey = "";

    this.gradeProg = this.program(VERT, GRADE_FRAG);
    this.blurProg = this.program(VERT, BLUR_FRAG);
    this.gamutProg = this.program(VERT, GAMUT_FRAG);
    this.denoiseProg = this.program(VERT, DENOISE_FRAG);
    this.brightProg = this.program(VERT, BRIGHT_FRAG);
    this.healProg = this.program(VERT, HEALPREP_FRAG);

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    for (const prog of [this.gradeProg, this.blurProg, this.gamutProg, this.denoiseProg, this.brightProg, this.healProg]) {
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
    this.maskTex = gl.createTexture()!;
    this.uploadMask();
    this.uploadCurves();
    this.uploadLutData(2, new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1]));
    this.hasLut = false;
    if (this.lut) this.setLut(this.lut);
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
    let m = this.uniforms.get(prog);
    if (!m) this.uniforms.set(prog, (m = new Map()));
    if (!m.has(name)) m.set(name, this.gl.getUniformLocation(prog, name));
    return m.get(name)!;
  }

  private freeTarget(t: Target | null): null {
    if (t) {
      this.gl.deleteTexture(t.tex);
      this.gl.deleteFramebuffer(t.fbo);
    }
    return null;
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
  /**
   * Upload a new still/video frame. `w`/`h` are the intrinsic pixel dims.
   * Returns false when the GPU rejected the upload (caller falls back to 2D).
   * A new still is verified (GL error + texel readback); video frames that
   * re-use the same element take the fast path.
   */
  setSource(src: EngineSource, w: number, h: number): boolean {
    const gl = this.gl;
    const videoFrame = typeof HTMLVideoElement !== "undefined" && src instanceof HTMLVideoElement && this.source?.el === src;
    this.videoFrame = videoFrame;
    this.source = { el: src, w, h };
    this.srcW = w;
    this.srcH = h;
    if (this.lost || gl.isContextLost()) return false;

    // Preview texture must fit the GPU: larger sources are downscaled for the
    // texture only (srcW/srcH keep the true size; the decoded pixels are untouched).
    const fit = this.fitToTexture(src, w, h);
    this.texW = fit.w;
    this.texH = fit.h;
    const p3 = typeof HTMLCanvasElement !== "undefined" && fit.el instanceof HTMLCanvasElement && fit.el.dataset.kromaGamut === "p3";
    this.sourceGamut = p3 ? "p3" : "srgb";

    if (videoFrame) {
      this.uploadPlain(fit.el);
      this.finishSource();
      return true;
    }
    while (gl.getError() !== gl.NO_ERROR) {
      /* drain stale errors */
    }
    let ok = false;
    if (p3) {
      try {
        this.uploadP3(fit.el as HTMLCanvasElement, fit.w, fit.h);
        this.finishSource();
        ok = this.verifySource();
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      // sRGB path: let the browser convert (clips P3) — always better than a blank frame.
      this.sourceGamut = "srgb";
      try {
        this.uploadPlain(fit.el);
        this.finishSource();
        ok = this.verifySource();
      } catch {
        ok = false;
      }
    }
    return ok && !gl.isContextLost();
  }

  private uploadPlain(src: EngineSource) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  private finishSource() {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.sourceGen++;
    this.buildBlur();
  }

  /** Downscale (2D canvas, same colour space + gamut tag) anything over MAX_TEXTURE_SIZE. */
  private fitToTexture(src: EngineSource, w: number, h: number): { el: EngineSource; w: number; h: number } {
    const max = this.maxTexture;
    if (Math.max(w, h) <= max || typeof document === "undefined") return { el: src, w, h };
    const s = max / Math.max(w, h);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.floor(w * s));
    c.height = Math.max(1, Math.floor(h * s));
    const p3 = src instanceof HTMLCanvasElement && src.dataset.kromaGamut === "p3";
    const ctx = c.getContext("2d", p3 ? ({ colorSpace: "display-p3" } as CanvasRenderingContext2DSettings) : undefined)!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src as CanvasImageSource, 0, 0, c.width, c.height);
    if (p3) c.dataset.kromaGamut = "p3";
    return { el: c, w: c.width, h: c.height };
  }

  /** True when the working texture holds real texels (no GL error, alpha > 0). */
  private verifySource(): boolean {
    const gl = this.gl;
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.gamutFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.srcTex, 0);
    let ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    if (ok) {
      const px = new Uint8Array(4);
      let alpha = 0;
      for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        gl.readPixels(Math.floor(this.texW * fx), Math.floor(this.texH * fy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        alpha = Math.max(alpha, px[3]);
      }
      ok = alpha > 0 && gl.getError() === gl.NO_ERROR;
    }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return ok;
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
    if (!tagged) throw new Error("unpackColorSpace unsupported");
    gl.bindTexture(gl.TEXTURE_2D, this.p3Tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    // Raw P3 code values: no browser colour conversion on the way in.
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    } finally {
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      try {
        cs.unpackColorSpace = "srgb";
      } catch {
        /* noop */
      }
    }
    if (gl.getError() !== gl.NO_ERROR) throw new Error("P3 upload rejected");
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.gamutFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.srcTex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      throw new Error("gamut framebuffer incomplete");
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.gamutProg);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.p3Tex);
    gl.uniform1i(gl.getUniformLocation(this.gamutProg, "u_src"), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // Detach so the working texture is never a bound render target while sampled / mipmapped.
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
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
    const bw = Math.max(8, Math.round((this.texW || this.srcW) / 6));
    const bh = Math.max(8, Math.round((this.texH || this.srcH) / 6));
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

  /** One BLUR_FRAG pass (`dx`,`dy` = uv step; 0,0 = mip-filtered copy/downscale). */
  private blurPass(from: WebGLTexture, to: Target, dx: number, dy: number) {
    const gl = this.gl;
    gl.useProgram(this.blurProg);
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
    gl.viewport(0, 0, to.w, to.h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, from);
    gl.uniform1i(this.u(this.blurProg, "u_src"), 0);
    gl.uniform2f(this.u(this.blurProg, "u_dir"), dx, dy);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * Gaussian of ≈`sigma` texels on `a` (in place, `b` = scratch) as 4 separable
   * passes with growing strides (the 9-tap kernel is σ ≈ 1.64·stride).
   */
  private gaussChain(a: Target, b: Target, sigma: number, out: Target = a) {
    const steps = [1, 1.6, 2.4, 3.4];
    const s = sigma / (1.64 * Math.sqrt(steps.reduce((acc, k) => acc + k * k, 0)));
    let src = a;
    for (const k of steps) {
      this.blurPass(src.tex, b, (k * s) / b.w, 0);
      this.blurPass(b.tex, out, 0, (k * s) / out.h);
      src = out;
    }
  }

  /** Small-radius base for Magic Polish micro-contrast (≈0.2 % of the long edge). */
  private ensureBlurS() {
    if (this.blurS && this.blurSGen === this.sourceGen) return;
    const bw = Math.max(8, Math.round(this.texW / 4));
    const bh = Math.max(8, Math.round(this.texH / 4));
    this.blurS = this.target(bw, bh, this.blurS);
    this.blurS2 = this.target(bw, bh, this.blurS2);
    this.blurPass(this.srcTex, this.blurS, 0, 0);
    this.blurPass(this.blurS.tex, this.blurS2, 1 / bw, 0);
    this.blurPass(this.blurS2.tex, this.blurS, 0, 1 / bh);
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.blurSGen = this.sourceGen;
  }

  /** Luma percentiles / clipping / saturation of the source, from a 128px proxy. */
  private ensureStats() {
    if (this.stats && this.statsGen === this.sourceGen) return;
    const gl = this.gl;
    const s = 128 / Math.max(this.texW, this.texH, 1);
    const w = Math.max(1, Math.round(this.texW * s));
    const h = Math.max(1, Math.round(this.texH * s));
    this.statsT = this.target(w, h, this.statsT);
    this.blurPass(this.srcTex, this.statsT, 0, 0);
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const hist = new Uint32Array(256);
    let clip = 0;
    let sat = 0;
    let cr = 0, cg = 0, cb = 0, cn = 0;
    const n = w * h;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      hist[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]++;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      if (mx >= 250) clip++;
      sat += mx > 0 ? (mx - mn) / mx : 0;
      // Cast estimate (shades-of-grey, p = 6): skip clipped, near-black and
      // strongly coloured pixels, which say more about objects than the light.
      if (mx < 250 && mx > 20 && mx - mn < mx * 0.65) {
        cr += SRGB_LIN6[r];
        cg += SRGB_LIN6[g];
        cb += SRGB_LIN6[b];
        cn++;
      }
    }
    const ref = Math.cbrt(Math.sqrt(cg)); // ^(1/6)
    const gain = (sum: number) => (cn > n * 0.02 && sum > 0 ? Math.min(2.2, Math.max(0.45, ref / Math.cbrt(Math.sqrt(sum)))) : 1);
    const pct = (q: number) => {
      let acc = 0;
      for (let i = 0; i < 256; i++) {
        acc += hist[i];
        if (acc >= q * n) return i / 255;
      }
      return 1;
    };
    const next: SourceStats = { p25: pct(0.25), p50: pct(0.5), p98: pct(0.98), clip: clip / n, sat: sat / n, castR: gain(cr), castB: gain(cb) };
    // Video: ease toward the new frame's stats so the auto-grade doesn't flicker.
    const prev = this.stats;
    if (prev && this.videoFrame) {
      for (const k of Object.keys(next) as (keyof SourceStats)[]) next[k] = prev[k] + (next[k] - prev[k]) * 0.15;
    }
    this.stats = next;
    this.statsGen = this.sourceGen;
  }

  /** Content-aware Magic Polish gains: [highlight shoulder, shadow toe, vibrance, micro-contrast]. */
  private polishGains(): [number, number, number, number] {
    const st = this.stats ?? { p25: 0.3, p50: 0.45, p98: 0.9, clip: 0, sat: 0.3 };
    const sat01 = (v: number) => Math.min(1, Math.max(0, v));
    const hl = 0.35 + 1.3 * sat01((st.p98 - 0.8) / 0.18) + Math.min(0.8, st.clip * 8);
    const sh = 0.45 + 1.1 * sat01((0.42 - st.p25) / 0.3);
    const vib = 0.42 - 0.32 * sat01((st.sat - 0.15) / 0.4);
    const mc = 0.85;
    return [hl, sh, vib, mc];
  }

  /** Linear-light gains for Indoor Cast Fix, luminance-preserving. */
  private castGains(): [number, number, number] {
    const k = Math.min(1, this.params.castFix / 100);
    if (!(k > 0) || !this.stats) return [1, 1, 1];
    const r = this.stats.castR ** k;
    const b = this.stats.castB ** k;
    const l = 0.2126 * r + 0.7152 + 0.0722 * b;
    return [r / l, 1 / l, b / l];
  }

  /** Bright-pass → halation blur (A) → wider bloom (C). Cached by source + threshold + radius. */
  private ensureHalo() {
    const p = this.params;
    const key = `${this.sourceGen}|${p.halationThreshold}|${p.halationRadius}`;
    if (this.haloA && this.haloKey === key) return;
    const gl = this.gl;
    const long = Math.max(this.texW, this.texH, 1);
    const s = Math.min(1, HALO_EDGE / long);
    const w = Math.max(8, Math.round(this.texW * s));
    const h = Math.max(8, Math.round(this.texH * s));
    this.haloA = this.target(w, h, this.haloA, true);
    this.haloB = this.target(w, h, this.haloB, true);
    this.haloC = this.target(w, h, this.haloC, true);

    gl.useProgram(this.brightProg);
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.haloA.fbo);
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(this.u(this.brightProg, "u_src"), 0);
    gl.uniform2f(this.u(this.brightProg, "u_step"), 0.25 / w, 0.25 / h);
    gl.uniform1f(this.u(this.brightProg, "u_lod"), Math.max(0, Math.log2(this.texW / w) - 1));
    gl.uniform1f(this.u(this.brightProg, "u_thr"), Math.min(1, Math.max(0, p.halationThreshold / 100)));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Radius → σ as a fraction of the long edge (0.4 % … 4 %), bloom 2.6× wider.
    const r = Math.min(1, Math.max(0, p.halationRadius / 100));
    const longPx = Math.max(w, h);
    const sigH = (0.004 + 0.036 * Math.pow(r, 1.3)) * longPx;
    const sigB = sigH * 2.6;
    this.gaussChain(this.haloA, this.haloB, sigH);
    // Continue from the halation buffer into C for the bloom (variances add).
    this.blurPass(this.haloA.tex, this.haloC, 0, 0);
    this.gaussChain(this.haloC, this.haloB, Math.sqrt(sigB * sigB - sigH * sigH));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.haloKey = key;
  }

  /** Edge-preserving denoise of the working texture, cached by source + strength. */
  private ensureDenoise() {
    const p = this.params;
    const key = `${this.sourceGen}|${p.denoise}`;
    if (this.denoiseT && this.denoiseKey === key) return;
    const gl = this.gl;
    const w = this.texW, h = this.texH;
    if (!this.denoiseT || this.denoiseT.w !== w || this.denoiseT.h !== h) {
      this.denoiseT = this.freeTarget(this.denoiseT);
      this.denoiseT = this.target(w, h, null);
    }
    const t = this.denoiseT;
    // Never sample a texture while it is the render target.
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.useProgram(this.denoiseProg);
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(this.u(this.denoiseProg, "u_src"), 0);
    gl.uniform2f(this.u(this.denoiseProg, "u_px"), 1 / w, 1 / h);
    gl.uniform1f(this.u(this.denoiseProg, "u_amt"), Math.min(1, Math.max(0, p.denoise / 100)));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.denoiseKey = key;
  }

  /** Spot-heal pyramid: (rgb·w, w) at half res + mips. Cached by source + mask upload. */
  private ensureHeal() {
    const key = `${this.sourceGen}|${this.maskVersion}`;
    if (this.healT && this.healKey === key) return;
    const gl = this.gl;
    const w = Math.max(8, Math.round(this.texW / 2));
    const h = Math.max(8, Math.round(this.texH / 2));
    if (!this.healT || this.healT.w !== w || this.healT.h !== h) {
      this.healT = this.freeTarget(this.healT);
      this.healT = this.target(w, h, null, true);
    }
    const t = this.healT;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.useProgram(this.healProg);
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(this.u(this.healProg, "u_src"), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.uniform1i(this.u(this.healProg, "u_mask"), 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.healKey = key;
  }

  /** Build whatever Labs caches the current params need (never in LUT-bake mode). */
  private prepareLabs() {
    const p = this.params;
    if (p.denoise > 0) this.ensureDenoise();
    else if (this.denoiseT) {
      this.denoiseT = this.freeTarget(this.denoiseT); // 4 B/px at full res: release when off
      this.denoiseKey = "";
    }
    if (p.polish > 0) {
      this.ensureBlurS();
      this.ensureStats();
    }
    if (p.castFix > 0) this.ensureStats();
    if (p.halation > 0) this.ensureHalo();
    if (this.brushMask && p.heal > 0) this.ensureHeal();
    else if (this.healT) {
      this.healT = this.freeTarget(this.healT);
      this.healKey = "";
    }
  }

  // ----------------------------------------------------------- brush mask --
  /**
   * Retouch mask covering the whole image (any resolution, source orientation,
   * y-down like a canvas). R = skin smooth, G = spot heal; values are multiplied
   * by alpha, so both "opaque on black" and "colour on transparent" work.
   * Pass the same canvas again after painting to re-upload; `null` clears it.
   */
  setBrushMask(mask: TexImageSource | null) {
    this.brushMask = mask;
    this.maskVersion++;
    if (this.lost || this.gl.isContextLost()) return;
    this.uploadMask();
  }

  get hasBrushMask() {
    return this.brushMask !== null;
  }

  private uploadMask() {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    if (this.brushMask) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, this.brushMask);
      } finally {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
      }
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // ----------------------------------------------------------- straighten --
  private straightenGeom() {
    const rad = ((this.params.straighten || 0) * Math.PI) / 180;
    const aspect = this.srcW > 0 && this.srcH > 0 ? this.srcW / this.srcH : 1;
    return { rad, aspect, zoom: straightenZoom(rad, aspect) };
  }

  /**
   * Map a normalised point on the displayed (straightened) image to the
   * normalised source position (both y-down, 0..1). Use it to paint the brush
   * mask in source space while the user draws on the rotated preview.
   */
  viewToSource(x: number, y: number): [number, number] {
    const { rad, aspect, zoom } = this.straightenGeom();
    if (rad === 0) return [x, y];
    const qx = (x - 0.5) * aspect, qy = 0.5 - y; // y-up pixel space
    const c = Math.cos(rad), s = Math.sin(rad);
    const px = (qx * c - qy * s) / zoom, py = (qx * s + qy * c) / zoom;
    return [px / aspect + 0.5, 0.5 - py];
  }

  /** Inverse of {@link viewToSource}. */
  sourceToView(x: number, y: number): [number, number] {
    const { rad, aspect, zoom } = this.straightenGeom();
    if (rad === 0) return [x, y];
    const px = (x - 0.5) * aspect * zoom, py = (0.5 - y) * zoom;
    const c = Math.cos(rad), s = Math.sin(rad);
    const qx = px * c + py * s, qy = -px * s + py * c;
    return [qx / aspect + 0.5, 0.5 - qy];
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
    this.lut = lut;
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
    const spatial = !opts.pointOnly;
    if (spatial) this.prepareLabs();
    const image = spatial && p.denoise > 0 && this.denoiseT ? this.denoiseT.tex : this.srcTex;
    gl.useProgram(prog);
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, w, h);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, image);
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
    const polishOn = p.polish > 0;
    const haloOn = spatial && p.halation > 0 && !!this.haloA && !!this.haloC;
    const maskOn = spatial && !!this.brushMask;
    const bind = (unit: number, name: string, tex: WebGLTexture) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(u(name), unit);
    };
    bind(4, "u_orig", this.srcTex);
    bind(5, "u_blurS", spatial && polishOn && this.blurS ? this.blurS.tex : this.srcTex);
    bind(6, "u_halo", haloOn ? this.haloA!.tex : this.srcTex);
    bind(7, "u_bloom", haloOn ? this.haloC!.tex : this.srcTex);
    bind(8, "u_mask", this.maskTex);
    const healOn = maskOn && p.heal > 0 && !!this.healT;
    bind(9, "u_healTex", healOn ? this.healT!.tex : this.srcTex);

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

    // Labs.
    gl.uniform1f(u("u_polish"), polishOn ? Math.min(1, p.polish / 100) : 0);
    gl.uniform4fv(u("u_polishK"), polishOn ? this.polishGains() : [0, 0, 0, 0]);
    gl.uniform3fv(u("u_castGain"), this.castGains());
    gl.uniform1f(u("u_neon"), Math.min(1, Math.max(0, p.neonTame / 100)));
    gl.uniform1f(u("u_halation"), haloOn ? Math.min(1, p.halation / 100) : 0);
    gl.uniform1f(u("u_halThr"), Math.min(1, Math.max(0, p.halationThreshold / 100)));
    const geo = this.straightenGeom();
    gl.uniform1i(u("u_straighten"), spatial && geo.rad !== 0 ? 1 : 0);
    gl.uniform2f(u("u_rot"), Math.cos(geo.rad), Math.sin(geo.rad));
    gl.uniform1f(u("u_zoom"), geo.zoom);
    gl.uniform1f(u("u_aspect"), geo.aspect);
    gl.uniform1i(u("u_hasMask"), maskOn ? 1 : 0);
    gl.uniform1i(u("u_hasHeal"), healOn ? 1 : 0);
    gl.uniform1f(u("u_skin"), Math.min(1, Math.max(0, p.skinSmooth / 100)));
    gl.uniform1f(u("u_heal"), Math.min(1, Math.max(0, p.heal / 100)));
    gl.uniform2f(u("u_srcSize"), Math.max(1, this.texW), Math.max(1, this.texH));
    gl.uniform1f(u("u_srcLod"), Math.max(0, Math.log2(Math.max(this.texW, this.texH, 1) / Math.max(w, h, 1))));

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Size of the on-screen preview backbuffer for the current source. */
  previewSize(): [number, number] {
    const s = Math.min(1, PREVIEW_MAX_EDGE / Math.max(this.srcW, this.srcH, 1));
    return [Math.max(1, Math.round(this.srcW * s)), Math.max(1, Math.round(this.srcH * s))];
  }

  render() {
    if (!this.hasSource || this.lost || this.gl.isContextLost()) return;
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
    if (this.lost || this.gl.isContextLost()) throw new Error("GPU context lost — retry in a moment");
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
    if (!this.hasSource || this.lost || this.gl.isContextLost()) return null;
    const s = 256 / Math.max(this.srcW, this.srcH);
    const w = Math.max(1, Math.round(this.srcW * s));
    const h = Math.max(1, Math.round(this.srcH * s));
    const proxy = this.renderToImageData(w, h, { grainRes: this.previewSize() });
    return { hist: computeHistogram(proxy), proxy };
  }

  /**
   * Bake every colour (non-spatial) operation into a 3D LUT. The video path
   * hands this to ffmpeg `lut3d`, so exported footage matches the preview grade.
   */
  bakeLut(size = 33): CubeLut {
    const gl = this.gl;
    if (this.lost || gl.isContextLost()) throw new Error("GPU context lost — retry in a moment");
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

    // Polish gains come from the real source: measure it before the swap.
    if ((this.params.polish > 0 || this.params.castFix > 0) && this.hasSource) this.ensureStats();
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
    for (const t of [this.blurA, this.blurB, this.blurS, this.blurS2, this.haloA, this.haloB, this.haloC, this.denoiseT, this.statsT, this.healT]) {
      this.freeTarget(t);
    }
    this.blurS = this.blurS2 = this.haloA = this.haloB = this.haloC = this.denoiseT = this.statsT = this.healT = null;
    gl.deleteTexture(this.maskTex);
    this.brushMask = null;
    gl.deleteProgram(this.gradeProg);
    gl.deleteProgram(this.blurProg);
    gl.deleteProgram(this.denoiseProg);
    gl.deleteProgram(this.brightProg);
    gl.deleteProgram(this.healProg);
    this.canvas.removeEventListener("webglcontextlost", this.handleLost);
    this.canvas.removeEventListener("webglcontextrestored", this.handleRestored);
    this.onLost = this.onRestored = null;
    this.source = null;
    // Deliberately NOT calling WEBGL_lose_context.loseContext(): a remount that
    // re-uses this <canvas> (StrictMode, Fast Refresh) would get a dead context.
  }
}
