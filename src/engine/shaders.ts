// GLSL ES 3.00 sources for the KROMA grading pipeline.

export const VERT = /* glsl */ `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

/** Separable 9-tap gaussian, used to build the large-radius local-contrast base. */
export const BLUR_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_src;
uniform vec2 u_dir; // texel step * direction
void main() {
  vec3 c = texture(u_src, v_uv).rgb * 0.2270270270;
  c += texture(u_src, v_uv + u_dir * 1.3846153846).rgb * 0.3162162162;
  c += texture(u_src, v_uv - u_dir * 1.3846153846).rgb * 0.3162162162;
  c += texture(u_src, v_uv + u_dir * 3.2307692308).rgb * 0.0702702703;
  c += texture(u_src, v_uv - u_dir * 3.2307692308).rgb * 0.0702702703;
  outColor = vec4(c, 1.0);
}`;

export const GRADE_FRAG = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_image;  // working source (denoised when Night Denoise is on)
uniform sampler2D u_orig;   // untouched source (peek / split "before")
uniform sampler2D u_blur;
uniform sampler2D u_blurS;  // small-radius base (Magic Polish micro-contrast)
uniform sampler2D u_halo;   // bright-pass, halation-radius blur (linear light)
uniform sampler2D u_bloom;  // bright-pass, wider bloom blur (linear light)
uniform sampler2D u_mask;   // brush mask: R = skin smooth, G = spot heal (A = coverage)
uniform sampler2D u_curve;
uniform sampler3D u_lut;

uniform vec2 u_texel;
uniform vec2 u_grainRes;
uniform float u_seed;

uniform float u_exposure, u_contrast, u_highlights, u_shadows, u_whites, u_blacks;
uniform float u_temp, u_tint, u_vibrance, u_saturation;
uniform vec3 u_hsl[8];
uniform float u_hueCenter[8];
uniform float u_hueWidth[8];

uniform float u_sharpen, u_sharpenMask, u_clarity, u_texture, u_dehaze;
uniform float u_vignette, u_grain, u_grainSize;

// Labs
uniform float u_polish;     // 0..1 Magic Polish strength
uniform vec4 u_polishK;     // content-aware gains: x highlight shoulder, y shadow toe, z vibrance, w micro-contrast
uniform vec3 u_castGain;    // linear-light gains that neutralise the measured cast (1,1,1 = off)
uniform float u_neon;       // 0..1 Neon Tamer strength
uniform float u_halation;   // 0..1
uniform float u_halThr;     // 0..1 bright-pass threshold (core protection)
uniform int u_straighten;   // 1 when a non-zero rotation is active
uniform vec2 u_rot;         // cos, sin of the straighten angle
uniform float u_zoom;       // crop-to-fill scale
uniform float u_aspect;     // image width / height
uniform int u_hasMask;
uniform int u_hasHeal;
uniform sampler2D u_healTex; // (rgb·w, w), w = 0 under heal strokes, mipmapped
uniform float u_skin, u_heal;
uniform vec2 u_srcSize;     // working-texture size in texels
uniform float u_srcLod;     // mip level matching the output pixel pitch

uniform int u_hasLut;
uniform float u_lutSize, u_lutMix;

uniform int u_showMask;   // Alt/Option held while editing sharpening mask
uniform int u_pointOnly;  // bake mode: colour-only ops (for LUT baking)
uniform int u_peek;       // "\\" held: show original
uniform float u_split;    // <0 disabled, else 0..1 x position of before/after divider

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float luma(vec3 c) { return dot(c, LUMA); }

vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((max(c, 0.0) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toSrgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5;
  float d = mx - mn;
  if (d < 1e-5) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
  float h;
  if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}
float hue2rgb(float p, float q, float t) {
  t = fract(t);
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
vec3 hsl2rgb(vec3 hsl) {
  if (hsl.y < 1e-5) return vec3(hsl.z);
  float q = hsl.z < 0.5 ? hsl.z * (1.0 + hsl.y) : hsl.z + hsl.y - hsl.z * hsl.y;
  float p = 2.0 * hsl.z - q;
  return vec3(hue2rgb(p, q, hsl.x + 1.0 / 3.0), hue2rgb(p, q, hsl.x), hue2rgb(p, q, hsl.x - 1.0 / 3.0));
}

float hash(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}
float valueNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i), b = hash(i + vec2(1, 0)), c = hash(i + vec2(0, 1)), d = hash(i + vec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float curveLookup(float v, int ch) {
  vec4 s = texture(u_curve, vec2(clamp(v, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0, 0.5));
  return ch == 0 ? s.r : ch == 1 ? s.g : ch == 2 ? s.b : s.a;
}

// --- spatial detail stage (operates on display-referred sRGB) --------------
vec3 detailStage(vec3 c, vec2 uv, out float edgeMask) {
  edgeMask = 0.0;
  float L = luma(c);

  vec3 n = texture(u_image, uv + vec2(u_texel.x, 0.0)).rgb;
  vec3 s = texture(u_image, uv - vec2(u_texel.x, 0.0)).rgb;
  vec3 e = texture(u_image, uv + vec2(0.0, u_texel.y)).rgb;
  vec3 w = texture(u_image, uv - vec2(0.0, u_texel.y)).rgb;
  float ln = luma(n), ls = luma(s), le = luma(e), lw = luma(w);

  // Dehaze — dark-channel prior on the blurred base.
  if (abs(u_dehaze) > 0.001) {
    vec3 base = texture(u_blur, uv).rgb;
    float dark = min(base.r, min(base.g, base.b));
    if (u_dehaze > 0.0) {
      float t = max(1.0 - u_dehaze * 0.85 * dark, 0.25);
      c = (c - vec3(0.92) * (1.0 - t)) / t;
    } else {
      c = mix(c, vec3(0.86, 0.87, 0.88), -u_dehaze * 0.45 * (0.4 + 0.6 * (1.0 - dark)));
    }
    L = luma(c);
  }

  // Magic Polish micro-contrast — small-radius local contrast, soft-limited
  // so edges never ring into halos.
  if (u_polish > 0.0 && u_polishK.w > 0.0) {
    // Band-pass (one mip above the output pitch minus the small base) so
    // structure gets the punch, not sensor noise.
    float bl = luma(textureLod(u_blurS, uv, 0.0).rgb);
    float dd = luma(textureLod(u_image, uv, u_srcLod + 1.0).rgb) - bl;
    dd = dd / (1.0 + abs(dd) * 7.0);
    float midW = 1.0 - pow(abs(L * 2.0 - 1.0), 2.0);
    c += dd * u_polish * u_polishK.w * (0.55 + 0.45 * midW);
    L = luma(c);
  }

  // Clarity — large-radius local contrast, midtone weighted.
  if (abs(u_clarity) > 0.001) {
    float blurL = luma(texture(u_blur, uv).rgb);
    float mid = 1.0 - pow(abs(L * 2.0 - 1.0), 2.0);
    c += (L - blurL) * u_clarity * 1.35 * mid;
  }

  // Texture — medium-frequency detail from the 4-neighbourhood.
  float avg = (ln + ls + le + lw) * 0.25;
  if (abs(u_texture) > 0.001) {
    c += (L - avg) * u_texture * 1.6;
  }

  // Sharpening with edge-only masking (Lightroom-style "Masking").
  float grad = length(vec2(le - lw, ln - ls));
  float thr = u_sharpenMask * 0.12;
  edgeMask = u_sharpenMask <= 0.001 ? 1.0 : smoothstep(thr, thr + 0.035, grad);
  if (u_sharpen > 0.001) {
    c += (L - avg) * u_sharpen * 3.2 * edgeMask;
  }
  return c;
}

// Magic Polish (colour part, point-wise so it also bakes into video LUTs):
// highlight shoulder above 0.75, black-preserving shadow toe, skin-safe vibrance.
vec3 polishStage(vec3 p) {
  if (u_polish <= 0.0) return p;
  float k = u_polish;
  float L = luma(p);
  // Shoulder on a max-channel-aware brightness so saturated highlights
  // (pure greens / reds) are recovered too, not only bright neutrals.
  float B = 0.5 * (L + max(p.r, max(p.g, p.b)));
  float ratio = 1.0;
  const float T = 0.75;
  if (B > T) {
    float x = (B - T) / (1.0 - T);
    ratio = (T + (1.0 - T) * x / (1.0 + k * u_polishK.x * x)) / B;
  }
  // Black-preserving toe (zero lift at 0, peaks around L ≈ 0.17, gone by 0.5).
  if (L < 0.5) {
    float x = L / 0.5;
    float nL = L + k * u_polishK.y * 0.5 * x * (1.0 - x) * (1.0 - x);
    ratio *= L > 1e-4 ? nL / L : 1.0;
  }
  p *= ratio;

  vec3 q = clamp(p, 0.0, 1.0);
  float mx = max(q.r, max(q.g, q.b));
  float mn = min(q.r, min(q.g, q.b));
  float sat = (mx - mn) / max(mx, 1e-4);
  float hueDeg = rgb2hsl(q).x * 360.0;
  float skin = smoothstep(8.0, 18.0, hueDeg) * (1.0 - smoothstep(46.0, 58.0, hueDeg)) * smoothstep(0.04, 0.12, sat);
  float v = k * u_polishK.z * (1.0 - sat) * (1.0 - sat) * (1.0 - 0.85 * skin);
  float L2 = luma(p);
  return mix(vec3(L2), p, 1.0 + v);
}

// Neon Tamer (point-wise): LED light clips one or two channels, which wipes
// out all structure. Pull bright, near-pure colours toward their own brightness;
// orange-ish hues (skin, tungsten) and anything less saturated stay untouched.
vec3 neonStage(vec3 p) {
  if (u_neon <= 0.0) return p;
  vec3 q = clamp(p, 0.0, 1.0);
  float mx = max(q.r, max(q.g, q.b));
  float sat = (mx - min(q.r, min(q.g, q.b))) / max(mx, 1e-4);
  float hueDeg = rgb2hsl(q).x * 360.0;
  float warm = smoothstep(10.0, 20.0, hueDeg) * (1.0 - smoothstep(60.0, 75.0, hueDeg));
  float t = u_neon * smoothstep(0.5, 0.95, sat) * smoothstep(0.4, 0.9, mx) * (1.0 - warm);
  return mix(p, vec3(mix(luma(q), mx, 0.4)), 0.55 * t);
}

vec3 colorStage(vec3 c) {
  if (u_castGain != vec3(1.0)) c = toSrgb(toLinear(c) * u_castGain);
  c = neonStage(c);
  c = polishStage(c);
  // Linear-light exposure & white balance.
  vec3 lin = toLinear(c) * exp2(u_exposure);
  vec3 wb = vec3(1.0 + 0.24 * u_temp + 0.06 * u_tint, 1.0 - 0.20 * u_tint, 1.0 - 0.24 * u_temp + 0.06 * u_tint);
  wb /= luma(wb);
  lin *= wb;
  vec3 p = toSrgb(lin);

  // Tonal regions — luminance-ratio scaling preserves hue.
  float L = luma(p);
  float hm = smoothstep(0.45, 1.0, L);
  float sm = 1.0 - smoothstep(0.0, 0.55, L);
  float wm = smoothstep(0.7, 1.05, L);
  float bm = 1.0 - smoothstep(0.0, 0.28, L);
  float d = u_highlights * 0.32 * hm * (u_highlights < 0.0 ? L : 1.0 - L * 0.5)
          + u_shadows * 0.30 * sm * (1.0 - L)
          + u_whites * 0.22 * wm
          + u_blacks * 0.16 * bm;
  float nL = max(L + d, 0.0);
  p = L > 0.002 ? p * (nL / L) : p + d;

  // Contrast — sigmoid around mid grey, softer than a linear stretch.
  if (abs(u_contrast) > 0.001) {
    float k = u_contrast;
    vec3 x = clamp(p, 0.0, 1.0);
    vec3 s = x * x * (3.0 - 2.0 * x);
    p = k > 0.0 ? mix(p, s + (p - x), k * 0.9) : mix(p, vec3(0.5) + (p - 0.5) * 0.55, -k * 0.75);
  }

  // 8-channel HSL mixer.
  vec3 hsl = rgb2hsl(clamp(p, 0.0, 1.0));
  float hueDeg = hsl.x * 360.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float dist = abs(mod(hueDeg - u_hueCenter[i] + 540.0, 360.0) - 180.0);
    float w = 1.0 - smoothstep(0.0, u_hueWidth[i], dist);
    acc += w * u_hsl[i];
  }
  float chroma = smoothstep(0.02, 0.25, hsl.y);
  acc *= chroma;
  hsl.x = fract(hsl.x + acc.x * (30.0 / 360.0));
  hsl.y = clamp(hsl.y * (1.0 + acc.y), 0.0, 1.0);
  hsl.z = clamp(hsl.z + acc.z * 0.22 * hsl.y, 0.0, 1.0);
  vec3 mixed = hsl2rgb(hsl);
  p = mixed + (p - clamp(p, 0.0, 1.0)); // keep out-of-range headroom

  // Vibrance (protects already-saturated colours & skin) then saturation.
  L = luma(p);
  float sat = max(p.r, max(p.g, p.b)) - min(p.r, min(p.g, p.b));
  float skin = smoothstep(0.0, 0.1, p.r - p.g) * smoothstep(0.0, 0.1, p.g - p.b);
  p = mix(vec3(L), p, 1.0 + u_vibrance * (1.0 - sat) * (1.0 - 0.5 * skin));
  p = mix(vec3(L), p, 1.0 + u_saturation);

  // Tone curves: per-channel, then luma.
  p = clamp(p, 0.0, 1.0);
  p = vec3(curveLookup(p.r, 0), curveLookup(p.g, 1), curveLookup(p.b, 2));
  L = luma(p);
  float cl = curveLookup(L, 3);
  p = L > 0.002 ? clamp(p * (cl / L), 0.0, 1.0) : vec3(cl);

  // 3D LUT.
  if (u_hasLut == 1 && u_lutMix > 0.001) {
    vec3 coord = p * ((u_lutSize - 1.0) / u_lutSize) + 0.5 / u_lutSize;
    p = mix(p, texture(u_lut, coord).rgb, u_lutMix);
  }
  return p;
}

// uv offset for a radius expressed as a fraction of the image long edge.
vec2 longEdgeUv(float frac) {
  float longPx = max(u_srcSize.x, u_srcSize.y);
  return frac * longPx / u_srcSize;
}

// Brush retouch: spot heal (G) then frequency-separation skin smoothing (R).
vec3 retouchStage(vec3 c, vec2 uv) {
  vec4 m = textureLod(u_mask, uv, 0.0);
  float mh = clamp(m.g * m.a * u_heal, 0.0, 1.0);
  float ms = clamp(m.r * m.a * u_skin, 0.0, 1.0);

  if (mh > 0.002 && u_hasHeal == 1) {
    // Pull-push inpaint: u_healTex holds (rgb·w, w) with w = 0 under the
    // stroke; walking up its mips, the first levels with coverage fill the
    // hole smoothly from the surrounding pixels.
    vec3 fill = vec3(0.0);
    float acc = 0.0;
    for (int l = 0; l < 12; l++) {
      vec4 s = textureLod(u_healTex, uv, float(l));
      if (s.a > 1e-4) {
        float t = (1.0 - acc) * smoothstep(0.05, 0.6, s.a);
        fill += (s.rgb / s.a) * t;
        acc += t;
      }
      if (acc > 0.995) break;
    }
    fill /= max(acc, 1e-4);
    // Re-inject fine grain/texture from clean skin just outside the stroke,
    // along the (smooth) coverage gradient so the source offset doesn't jump.
    vec2 e = longEdgeUv(0.004);
    float lodG = 4.0;
    vec2 g = vec2(textureLod(u_healTex, uv + vec2(e.x, 0.0), lodG).a - textureLod(u_healTex, uv - vec2(e.x, 0.0), lodG).a,
                  textureLod(u_healTex, uv + vec2(0.0, e.y), lodG).a - textureLod(u_healTex, uv - vec2(0.0, e.y), lodG).a);
    vec2 dir = length(g) > 1e-5 ? normalize(g) : vec2(1.0, 0.0);
    vec2 tq = uv + dir * longEdgeUv(0.03);
    vec3 hf = textureLod(u_image, tq, u_srcLod).rgb - textureLod(u_image, tq, u_srcLod + 1.5).rgb;
    fill += clamp(hf, -0.05, 0.05) * 0.8;
    c = mix(c, fill, mh);
  }

  if (ms > 0.002) {
    // Low/mid frequencies: edge-aware (RGB-range) disc blur on a lightly
    // prefiltered mip; the range reference is the near-full-res pixel so
    // colour edges (lips, eyes, hairline) don't bleed.
    float frac = mix(0.0035, 0.008, ms);
    vec2 R = longEdgeUv(frac);
    float lod = max(u_srcLod, log2(frac * max(u_srcSize.x, u_srcSize.y) / 6.0));
    vec3 ref = textureLod(u_image, uv, u_srcLod + 0.5).rgb;
    vec3 acc = ref;
    float wsum = 1.0;
    for (int i = 0; i < 16; i++) {
      float fi = float(i);
      float rr = sqrt((fi + 0.5) / 16.0);
      float a = fi * 2.39996323;
      vec3 sm = textureLod(u_image, uv + vec2(cos(a), sin(a)) * R * rr, lod).rgb;
      vec3 d = sm - ref;
      float w = exp(-dot(d, d) * 450.0);
      acc += sm * w;
      wsum += w;
    }
    vec3 low = acc / wsum;
    // Keep part of the finest band (pores) so skin doesn't turn plastic.
    vec3 fine = textureLod(u_image, uv, u_srcLod).rgb - textureLod(u_image, uv, u_srcLod + 1.5).rgb;
    vec3 smoothC = low + fine * 0.45;
    // Keep half of any detail-stage edits (sharpen / clarity) on smoothed skin.
    c = mix(c, smoothC + (c - textureLod(u_image, uv, u_srcLod).rgb) * 0.5, ms);
  }
  return c;
}

const vec3 HAL_TINT = vec3(1.0, 0.13, 0.025);

// CineStill-style halation (red/orange, highlight cores kept neutral) + faint bloom, in linear light.
vec3 halationStage(vec3 c, vec2 uv) {
  vec3 hal = textureLod(u_halo, uv, 0.0).rgb;
  vec3 bl = textureLod(u_bloom, uv, 0.0).rgb;
  float e = luma(hal);
  // Glow sits *around* bright sources: fade it where this pixel is itself
  // past the bright-pass threshold (same soft knee as BRIGHT_FRAG).
  float knee = 0.06 + 0.1 * (1.0 - u_halThr);
  float core = 1.0 - 0.85 * smoothstep(u_halThr - knee, u_halThr + knee, luma(c));
  vec3 lin = toLinear(c);
  lin += u_halation * (HAL_TINT * e * 1.7 * core + bl * 0.22 * (0.4 + 0.6 * core));
  return toSrgb(lin);
}

void main() {
  // Straighten: rotate about the centre in pixel space, zoomed to fill.
  vec2 uv = v_uv;
  if (u_straighten == 1 && u_pointOnly == 0) {
    vec2 q = (v_uv - 0.5) * vec2(u_aspect, 1.0);
    q = vec2(q.x * u_rot.x - q.y * u_rot.y, q.x * u_rot.y + q.y * u_rot.x) / u_zoom;
    uv = q / vec2(u_aspect, 1.0) + 0.5;
  }

  if (u_peek == 1) {
    outColor = vec4(texture(u_orig, v_uv).rgb, 1.0);
    return;
  }
  if (u_split >= 0.0 && v_uv.x < u_split) {
    outColor = vec4(texture(u_orig, uv).rgb, 1.0);
    return;
  }

  vec3 src = texture(u_image, uv).rgb;

  if (u_pointOnly == 1) {
    outColor = vec4(colorStage(src), 1.0);
    return;
  }

  float edge;
  vec3 c = detailStage(src, uv, edge);
  if (u_showMask == 1) {
    outColor = vec4(vec3(edge), 1.0);
    return;
  }
  if (u_hasMask == 1) c = retouchStage(c, uv);
  if (u_halation > 0.001) c = halationStage(c, uv);
  c = colorStage(c);

  // Vignette (aspect-aware, highlight-protected).
  if (abs(u_vignette) > 0.001) {
    vec2 q = (v_uv - 0.5) * vec2(u_grainRes.x / max(u_grainRes.y, 1.0), 1.0);
    float r = length(q) / length(vec2(u_grainRes.x / max(u_grainRes.y, 1.0), 1.0) * 0.5);
    float v = smoothstep(0.35, 1.05, r);
    c = u_vignette < 0.0 ? c * (1.0 + u_vignette * 0.85 * v) : mix(c, vec3(1.0), u_vignette * 0.7 * v);
  }

  // Organic film grain — two octaves of value noise, midtone weighted.
  if (u_grain > 0.001) {
    vec2 gp = v_uv * u_grainRes / mix(0.8, 3.5, u_grainSize);
    float g = valueNoise(gp + u_seed) * 0.65 + valueNoise(gp * 2.1 - u_seed) * 0.35;
    float L = luma(c);
    float mid = 0.35 + 0.65 * (1.0 - pow(abs(L * 2.0 - 1.0), 1.5));
    c += (g - 0.5) * u_grain * 0.22 * mid;
  }

  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/**
 * Night denoise pre-pass (runs at the working-texture resolution, cached).
 * Luma: 5×5 bilateral at source texel pitch. Chroma: 5×5 joint-bilateral on
 * mip 1 at a 2-texel stride (≈10 px footprint), guided by luma similarity.
 */
export const DENOISE_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_src;
uniform vec2 u_px;     // 1 / texture size
uniform float u_amt;   // 0..1
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
void main() {
  vec3 c = textureLod(u_src, v_uv, 0.0).rgb;
  float Y = dot(c, LUMA);
  float sr = mix(0.018, 0.075, u_amt);
  float ss = mix(0.9, 1.9, u_amt);
  float sc = mix(0.05, 0.14, u_amt);
  float isr = 1.0 / (2.0 * sr * sr), iss = 1.0 / (2.0 * ss * ss), isc = 1.0 / (2.0 * sc * sc);
  float accY = 0.0, wY = 0.0, wC = 0.0;
  vec2 accC = vec2(0.0);
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      vec2 o = vec2(float(i), float(j));
      float d2 = dot(o, o);
      float ys = dot(textureLod(u_src, v_uv + o * u_px, 0.0).rgb, LUMA);
      float dy = ys - Y;
      float w = exp(-d2 * iss - dy * dy * isr);
      accY += ys * w;
      wY += w;
      vec3 s2 = textureLod(u_src, v_uv + o * 2.0 * u_px, 1.0).rgb;
      float y2 = dot(s2, LUMA);
      float dc = y2 - Y;
      float wc = exp(-d2 * 0.12 - dc * dc * isc);
      accC += vec2(s2.b - y2, s2.r - y2) * wc;
      wC += wc;
    }
  }
  float Yo = mix(Y, accY / wY, min(1.0, u_amt * 1.15));
  vec2 Co = mix(vec2(c.b - Y, c.r - Y), accC / wC, min(1.0, u_amt * 1.7));
  float r = Yo + Co.y;
  float b = Yo + Co.x;
  float g = (Yo - 0.2126 * r - 0.0722 * b) / 0.7152;
  outColor = vec4(clamp(vec3(r, g, b), 0.0, 1.0), 1.0);
}`;

/** Spot-heal prep: premultiply the source by "clean" weight (0 under G strokes). */
export const HEALPREP_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_src;
uniform sampler2D u_mask;
void main() {
  vec4 m = texture(u_mask, v_uv);
  float w = clamp(1.0 - m.g * m.a * 1.5, 0.0, 1.0);
  outColor = vec4(texture(u_src, v_uv).rgb * w, w);
}`;

/**
 * Halation bright-pass: 4 sub-taps (pre-filtered one mip above the target
 * pitch so small speculars survive), soft-knee luma threshold, linear-light out.
 */
export const BRIGHT_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_src;
uniform vec2 u_step;   // quarter of a target texel, in uv
uniform float u_lod;
uniform float u_thr;   // 0..1 sRGB luma threshold
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((max(c, 0.0) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
void main() {
  vec3 acc = vec3(0.0);
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(k == 0 || k == 2 ? -1.0 : 1.0, k < 2 ? -1.0 : 1.0) * u_step;
    vec3 s = textureLod(u_src, v_uv + o, u_lod).rgb;
    float L = dot(s, LUMA);
    float knee = 0.06 + 0.1 * (1.0 - u_thr);
    float w = smoothstep(u_thr - knee, u_thr + knee, L);
    acc += toLinear(s) * w;
  }
  outColor = vec4(acc * 0.25, 1.0);
}`;

/**
 * Display P3 → sRGB perceptual gamut mapping (runs once per wide-gamut source).
 * Input texels carry P3-encoded values (unpackColorSpace = "display-p3"). We
 * linearise, convert primaries, compress out-of-gamut distances toward the
 * achromatic axis (ACES RGC curve) and shoulder any brightness the matrix
 * created, so saturated iPhone reds / greens / cyans keep their gradation on
 * sRGB screens instead of clipping flat.
 */
export const GAMUT_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_src;

// Column-major P3(D65) → sRGB(D65); rows sum to 1, so white stays white.
const mat3 P3_TO_SRGB = mat3(
  1.2249401, -0.0420569, -0.0196376,
 -0.2249404,  1.0420571, -0.0786361,
  0.0,        0.0,        1.0982735);

const float THR = 0.8;
const float LIM = 1.23;
const float PWR = 1.2;

vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((max(c, 0.0) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float compressD(float d) {
  if (d < THR) return d;
  float s = (LIM - THR) / pow(pow((1.0 - THR) / (LIM - THR), -PWR) - 1.0, 1.0 / PWR);
  float x = (d - THR) / s;
  return THR + s * x / pow(1.0 + pow(x, PWR), 1.0 / PWR);
}

void main() {
  vec3 p3 = toLinear(texture(u_src, v_uv).rgb);
  float peak = max(p3.r, max(p3.g, p3.b));
  vec3 c = P3_TO_SRGB * p3;
  float ach = max(c.r, max(c.g, c.b));
  if (ach > 1e-6) {
    vec3 d = (ach - c) / ach;
    d = vec3(compressD(d.r), compressD(d.g), compressD(d.b));
    c = ach - d * ach;
    // Soft highlight roll-off of matrix-created over-range.
    float r = ach / max(peak, 1e-6);
    if (r > 1.0) {
      float target = min(1.0, peak * (1.0 + 0.12 * tanh((r - 1.0) / 0.12)));
      c *= target / ach;
    }
  }
  outColor = vec4(toSrgb(c), 1.0);
}`;
