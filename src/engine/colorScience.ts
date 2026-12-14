/**
 * Colour-science constants shared by the DNG decoder (CPU) and the WebGL
 * gamut-mapping pass (GPU). All matrices are row-major, linear light.
 */
export type Mat3 = [number, number, number, number, number, number, number, number, number];
export type Vec3 = [number, number, number];

export const mul = (m: Mat3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];

export const mmul = (a: Mat3, b: Mat3): Mat3 => {
  const o = new Array(9).fill(0) as Mat3;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
};

export function inv3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error("Singular colour matrix");
  const s = 1 / det;
  return [A * s, -(b * i - c * h) * s, (b * f - c * e) * s, B * s, (a * i - c * g) * s, -(a * f - c * d) * s, C * s, -(a * h - b * g) * s, (a * e - b * d) * s];
}

export const D50: Vec3 = [0.96422, 1.0, 0.82521];
export const D65: Vec3 = [0.95047, 1.0, 1.08883];

const BRADFORD: Mat3 = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];

/** Bradford chromatic adaptation from one white (XYZ) to another. */
export function bradford(from: Vec3, to: Vec3): Mat3 {
  const s = mul(BRADFORD, from);
  const d = mul(BRADFORD, to);
  const scale: Mat3 = [d[0] / s[0], 0, 0, 0, d[1] / s[1], 0, 0, 0, d[2] / s[2]];
  return mmul(inv3(BRADFORD), mmul(scale, BRADFORD));
}

/** XYZ (D65) → linear Display P3 / linear sRGB. */
export const XYZ_TO_P3: Mat3 = [2.4934969, -0.9313836, -0.4027108, -0.8294890, 1.7626641, 0.0236247, 0.0358458, -0.0761724, 0.9568845];
export const XYZ_TO_SRGB: Mat3 = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252];

/** Linear Display P3 → linear sRGB (both D65). Rows sum to 1: white stays white. */
export const P3_TO_SRGB: Mat3 = [1.2249401, -0.2249404, 0.0, -0.0420569, 1.0420571, 0.0, -0.0196376, -0.0786361, 1.0982735];

/**
 * Perceptual gamut compression (ACES RGC-style): distances from the achromatic
 * axis beyond `threshold` are rolled off smoothly so the most saturated source
 * colour lands exactly on the target gamut boundary instead of clipping.
 */
export const GAMUT = { threshold: 0.8, limit: 1.23, power: 1.2 };

export function compressDistance(d: number, thr = GAMUT.threshold, lim = GAMUT.limit, p = GAMUT.power) {
  if (d < thr) return d;
  const s = (lim - thr) / Math.pow(Math.pow((1 - thr) / (lim - thr), -p) - 1, 1 / p);
  const x = (d - thr) / s;
  return thr + (s * x) / Math.pow(1 + Math.pow(x, p), 1 / p);
}

/** Compress out-of-gamut linear RGB toward the achromatic axis, then soft-roll highlights. */
export function gamutMap(rgb: Vec3, srcPeak: number): Vec3 {
  const ach = Math.max(rgb[0], rgb[1], rgb[2]);
  if (ach <= 0) return [0, 0, 0];
  const out: Vec3 = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const d = (ach - rgb[c]) / ach;
    out[c] = ach - compressDistance(d) * ach;
  }
  return highlightRolloff(out, srcPeak);
}

/**
 * Soft highlight roll-off: brightness the matrix *created* (out-of-gamut reds
 * reach 1.22) is shouldered back toward the source peak, hue-preserving.
 */
export function highlightRolloff(rgb: Vec3, srcPeak: number): Vec3 {
  const ach = Math.max(rgb[0], rgb[1], rgb[2]);
  const peak = Math.max(srcPeak, 1e-6);
  const r = ach / peak;
  if (r <= 1) return rgb.map((v) => Math.min(v, 1)) as Vec3;
  const k = 0.12;
  const target = Math.min(1, peak * (1 + k * Math.tanh((r - 1) / k))); // never past display white
  const s = target / ach;
  return [rgb[0] * s, rgb[1] * s, rgb[2] * s];
}

export const srgbEncode = (v: number) =>
  v <= 0.0031308 ? 12.92 * Math.max(0, v) : 1.055 * Math.pow(Math.min(v, 1), 1 / 2.4) - 0.055;
export const srgbDecode = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
