/**
 * HDR colour maths for the video path: bakes ONE 3D LUT that takes HLG / PQ
 * BT.2020 code values all the way to the delivery encoding, grade included.
 *
 *   decode → display-linear BT.2020, 1.0 = 203 nits (BT.2408 diffuse white)
 *          → BT.709 → hue-preserving tone-map → the SDR picture the user graded
 *   "sdr"  → grade → BT.709
 *   "hlg"  → grade → re-expand by the same per-pixel gain the tone-map took out
 *            (what a gain map does) + the out-of-gamut residual → HLG BT.2020
 *
 * A neutral grade is therefore an identity in HLG, and a graded one keeps its
 * highlights. Pure module: no DOM, unit-tested in tests/engine/hdr.test.mjs.
 */
import { compressDistance, inv3, mul, srgbDecode, srgbEncode, type Mat3, type Vec3 } from "./colorScience";
import type { CubeLut } from "./cubeLut";

export type HdrTransfer = "hlg" | "pq";

/** BT.2408 reference white, and the nominal peak HLG is graded for. */
export const WHITE_NITS = 203;
export const PEAK_NITS = 1000;
const PEAK = PEAK_NITS / WHITE_NITS;

/** Linear BT.2020 → BT.709, both D65 (BT.2087). */
const TO_709: Mat3 = [1.660491, -0.587641, -0.07285, -0.12455, 1.1329, -0.008349, -0.018151, -0.100579, 1.11873];
const TO_2020: Mat3 = inv3(TO_709);
const luma2020 = (c: Vec3) => 0.2627 * c[0] + 0.678 * c[1] + 0.0593 * c[2];
const luma709 = (c: Vec3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

// ------------------------------------------------------------ transfers --
const A = 0.17883277, B = 0.28466892, C = 0.55991073;
const hlgOetfInv = (v: number) => (v <= 0.5 ? (v * v) / 3 : (Math.exp((v - C) / A) + B) / 12);
const hlgOetf = (e: number) => (e <= 1 / 12 ? Math.sqrt(3 * Math.max(e, 0)) : A * Math.log(12 * e - B) + C);
/** OOTF system gamma for a 1000-nit display (BT.2100). */
const GAMMA = 1.2;

export function hlgToLinear(c: Vec3): Vec3 {
  const e: Vec3 = [hlgOetfInv(c[0]), hlgOetfInv(c[1]), hlgOetfInv(c[2])];
  const k = PEAK * Math.pow(Math.max(luma2020(e), 1e-9), GAMMA - 1);
  return [e[0] * k, e[1] * k, e[2] * k];
}

export function linearToHlg(c: Vec3): Vec3 {
  const d: Vec3 = [Math.max(c[0], 0) / PEAK, Math.max(c[1], 0) / PEAK, Math.max(c[2], 0) / PEAK];
  const k = Math.pow(Math.max(luma2020(d), 1e-12), (1 - GAMMA) / GAMMA);
  return [hlg1(d[0] * k), hlg1(d[1] * k), hlg1(d[2] * k)];
}
const hlg1 = (e: number) => Math.min(1, Math.max(0, hlgOetf(e)));

const M1 = 2610 / 16384, M2 = (2523 / 4096) * 128, C1 = 3424 / 4096, C2 = (2413 / 4096) * 32, C3 = (2392 / 4096) * 32;
const pqEotf = (v: number) => {
  const p = Math.pow(Math.max(v, 0), 1 / M2);
  return (10000 / WHITE_NITS) * Math.pow(Math.max(p - C1, 0) / (C2 - C3 * p), 1 / M1);
};

/** PQ is absolute up to 10 000 nits: shoulder everything above 800 into HLG's 1000. */
export function pqToLinear(c: Vec3): Vec3 {
  const l: Vec3 = [pqEotf(c[0]), pqEotf(c[1]), pqEotf(c[2])];
  const n = Math.max(l[0], l[1], l[2]);
  const knee = 800 / WHITE_NITS;
  if (n <= knee) return l;
  const s = shoulder(n, knee, 10000 / WHITE_NITS, PEAK) / n;
  return [l[0] * s, l[1] * s, l[2] * s];
}

/** Identity up to `knee`, then a C¹ rational roll-off that reaches `top` exactly at `peak`. */
function shoulder(x: number, knee: number, peak: number, top: number): number {
  if (x <= knee) return x;
  const t = Math.min(1, (x - knee) / (peak - knee));
  const m = (peak - knee) / (top - knee); // slope 1 at the knee
  return knee + ((top - knee) * m * t) / (1 + (m - 1) * t);
}

// ------------------------------------------------------------- tone map --
/** SDR keeps everything below 75 % of diffuse white untouched; 203 nits lands on ~94 % sRGB. */
const SDR_KNEE = 0.75;

/** Display-linear BT.2020 (1 = 203 nits) → linear BT.709 in 0..1, plus the gain that was removed. */
export function toneMap(hdr: Vec3): { sdr: Vec3; scale: number; inGamut: Vec3 } {
  const c = mul(TO_709, hdr);
  const n = Math.max(c[0], c[1], c[2]);
  if (n <= 0) return { sdr: [0, 0, 0], scale: 1, inGamut: [0, 0, 0] };
  // BT.2020-only colours pulled towards the achromatic axis (cyan is the farthest, 1.587).
  const inGamut = c.map((v) => n - n * compressDistance((n - v) / n, 0.85, 1.6)) as Vec3;
  const scale = shoulder(n, SDR_KNEE, PEAK, 1) / n;
  return { sdr: inGamut.map((v) => Math.min(1, Math.max(0, v * scale))) as Vec3, scale, inGamut };
}

/** Undo {@link toneMap} for a graded SDR pixel. */
function reExpand(graded: Vec3, sdr: Vec3, hdr: Vec3, scale: number, inGamut: Vec3): Vec3 {
  const base = mul(TO_2020, [graded[0] / scale, graded[1] / scale, graded[2] / scale]);
  const back = mul(TO_2020, inGamut);
  // The wide-gamut residual follows the grade's chroma: gone in B&W, damped by a hue shift.
  const y0 = luma709(sdr), y1 = luma709(graded);
  let dot = 0, len = 0;
  for (let i = 0; i < 3; i++) {
    dot += (sdr[i] - y0) * (graded[i] - y1);
    len += (sdr[i] - y0) ** 2;
  }
  const k = len > 1e-9 ? Math.min(2, Math.max(0, dot / len)) : 1;
  return [base[0] + (hdr[0] - back[0]) * k, base[1] + (hdr[1] - back[1]) * k, base[2] + (hdr[2] - back[2]) * k];
}

// ----------------------------------------------------------------- bake --
/** Trilinear lookup in a CubeLut (red fastest). */
export function sampleCube(lut: CubeLut, c: Vec3): Vec3 {
  const n = lut.size;
  const lo: number[] = [], f: number[] = [];
  for (let i = 0; i < 3; i++) {
    const p = Math.min(1, Math.max(0, c[i])) * (n - 1);
    lo[i] = Math.min(n - 2, Math.floor(p));
    f[i] = p - lo[i];
  }
  const out: Vec3 = [0, 0, 0];
  for (let corner = 0; corner < 8; corner++) {
    const r = corner & 1, g = (corner >> 1) & 1, b = corner >> 2;
    const w = (r ? f[0] : 1 - f[0]) * (g ? f[1] : 1 - f[1]) * (b ? f[2] : 1 - f[2]);
    if (w === 0) continue;
    const o = (((lo[2] + b) * n + lo[1] + g) * n + lo[0] + r) * 3;
    for (let i = 0; i < 3; i++) out[i] += w * lut.data[o + i];
  }
  return out;
}

export interface HdrBakeOptions {
  input: HdrTransfer;
  output: "hlg" | "sdr";
  /** Baked grade (sRGB-encoded in/out). Omit for a neutral transform. */
  grade?: CubeLut;
  size?: number;
}

/** One code-value triplet through the whole chain (what each LUT node holds). */
export function transformPixel(code: Vec3, o: Omit<HdrBakeOptions, "size">): Vec3 {
  const hdr = o.input === "hlg" ? hlgToLinear(code) : pqToLinear(code);
  const { sdr, scale, inGamut } = toneMap(hdr);
  if (!o.grade) return o.output === "sdr" ? (sdr.map(srgbEncode) as Vec3) : linearToHlg(reExpand(sdr, sdr, hdr, scale, inGamut));
  const graded = sampleCube(o.grade, sdr.map(srgbEncode) as Vec3).map((v) => Math.min(1, Math.max(0, v))) as Vec3;
  if (o.output === "sdr") return graded;
  return linearToHlg(reExpand(graded.map(srgbDecode) as Vec3, sdr, hdr, scale, inGamut));
}

/** Grade + HDR transform in a single `.cube` for ffmpeg `lut3d`. */
export function bakeHdrCube(o: HdrBakeOptions): CubeLut {
  const size = o.size ?? 65;
  const data = new Float32Array(size ** 3 * 3);
  const q = size - 1;
  for (let b = 0, i = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++, i += 3) data.set(transformPixel([r / q, g / q, b / q], o), i);
  return { title: `KROMA ${o.input.toUpperCase()} to ${o.output.toUpperCase()}`, size, data };
}

/** An sRGB colour as HLG code values at the same displayed brightness (mattes, pads). */
export function srgbToHlg(rgb: Vec3): Vec3 {
  return linearToHlg(mul(TO_2020, rgb.map(srgbDecode) as Vec3));
}
