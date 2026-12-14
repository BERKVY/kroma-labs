/**
 * Full-bit-depth DNG decode for Apple ProRAW and other *LinearRaw* DNGs.
 *
 * UTIF parses the TIFF tree and decompresses the 12/14/16-bit sensor data
 * (lossless JPEG or uncompressed). We then run a real DNG colour pipeline in
 * float — black/white level → AsShotNeutral white balance → ForwardMatrix or
 * inverse ColorMatrix → XYZ D50 → Bradford → linear Display P3 → baseline
 * exposure → highlight roll-off → tone curve — and only quantise (dithered) at
 * the very end. Mosaic (Bayer) DNGs and codecs UTIF can't read throw, and the
 * caller falls back to the largest embedded preview.
 */
import UTIF from "utif";
import {
  bradford,
  D50,
  D65,
  gamutMap,
  inv3,
  mmul,
  mul,
  P3_TO_SRGB,
  srgbEncode,
  XYZ_TO_P3,
  type Mat3,
  type Vec3,
} from "./colorScience";

export interface RawDecodeResult {
  width: number;
  height: number;
  /** RGBA8, encoded with the sRGB transfer curve in the `gamut` primaries. */
  rgba: Uint8ClampedArray;
  gamut: "p3" | "srgb";
  orientation: number;
  info: {
    sensorWidth: number;
    sensorHeight: number;
    bitsPerSample: number;
    compression: number;
    matrix: "ForwardMatrix" | "ColorMatrix" | "Identity";
    baselineExposure: number;
    toneCurve: "Profile" | "Default";
    downsample: number;
  };
}

export class RawUnsupported extends Error {}

type IFD = UTIF.IFD & { subIFD?: IFD[]; exifIFD?: IFD };

const num = (ifd: IFD | undefined, tag: number): number[] | undefined => {
  const v = ifd?.[`t${tag}`];
  return Array.isArray(v) && typeof v[0] === "number" ? (v as number[]) : undefined;
};

function allIfds(list: IFD[]): IFD[] {
  const out: IFD[] = [];
  const visit = (i: IFD) => {
    out.push(i);
    i.subIFD?.forEach(visit);
  };
  list.forEach(visit);
  return out;
}

const ILLUM_K: Record<number, number> = { 17: 2856, 21: 6504, 20: 5503, 23: 5003, 1: 5500, 2: 4200, 3: 2850, 10: 6500, 11: 7500 };

export function decodeLinearDng(buf: ArrayBuffer, opts: { maxEdge: number; gamut: "p3" | "srgb" }): RawDecodeResult {
  const ifds = UTIF.decode(buf) as IFD[];
  const all = allIfds(ifds);
  const main = ifds[0];

  const mosaic = all.find((i) => num(i, 262)?.[0] === 32803 && (num(i, 254)?.[0] ?? 0) === 0);
  const raw = all
    .filter((i) => num(i, 262)?.[0] === 34892 && (num(i, 254)?.[0] ?? 0) === 0 && (num(i, 277)?.[0] ?? 1) >= 3)
    .sort((a, b) => (num(b, 256)?.[0] ?? 0) * (num(b, 257)?.[0] ?? 0) - (num(a, 256)?.[0] ?? 0) * (num(a, 257)?.[0] ?? 0))[0];
  if (!raw) throw new RawUnsupported(mosaic ? "Bayer-mosaic DNG — using embedded preview" : "No LinearRaw image in this DNG");

  const compression = num(raw, 259)?.[0] ?? 1;
  if (![1, 7, 8].includes(compression)) throw new RawUnsupported(`DNG compression ${compression} not supported — using embedded preview`);
  const bps = num(raw, 258)?.[0] ?? 16;
  const spp = num(raw, 277)?.[0] ?? 3;
  const W = num(raw, 256)![0];
  const H = num(raw, 257)![0];
  if (W * H > 80e6) throw new RawUnsupported("Sensor too large for in-browser decode");

  (UTIF.decodeImage as unknown as (b: ArrayBuffer, i: IFD, all: IFD[]) => void)(buf, raw, ifds);
  const data = raw.data as Uint8Array;
  if (!data?.length) throw new RawUnsupported("Raw data could not be decompressed");

  // --- sample reader (UTIF leaves 16-bit LinearRaw little-endian; 12/14-bit MSB-packed) ---
  const rowBytes = Math.ceil((W * spp * bps) / 8);
  const read =
    bps === 16
      ? (x: number, y: number, c: number) => {
          const o = y * rowBytes + (x * spp + c) * 2;
          return data[o] | (data[o + 1] << 8);
        }
      : bps === 8
        ? (x: number, y: number, c: number) => data[y * rowBytes + x * spp + c]
        : (x: number, y: number, c: number) => {
            const pos = y * rowBytes * 8 + (x * spp + c) * bps;
            const o = pos >>> 3;
            const v = ((data[o] << 16) | (data[o + 1] << 8) | (data[o + 2] ?? 0)) >>> 0;
            return ((v << (pos & 7)) & 0xffffff) >>> (24 - bps);
          };

  // --- levels ---
  const blackTag = num(raw, 50714) ?? [0];
  const black = [0, 1, 2].map((c) => blackTag[Math.min(c, blackTag.length - 1)] ?? 0);
  const whiteTag = num(raw, 50717) ?? [2 ** bps - 1];
  const white = [0, 1, 2].map((c) => whiteTag[Math.min(c, whiteTag.length - 1)] ?? 2 ** bps - 1);
  const scale = white.map((w, c) => 1 / Math.max(1, w - black[c]));

  // --- crop to the active / default area ---
  const area = num(raw, 50829); // top, left, bottom, right
  let x0 = area?.[1] ?? 0, y0 = area?.[0] ?? 0;
  let cw = (area ? area[3] - area[1] : W), ch = (area ? area[2] - area[0] : H);
  const cropO = num(raw, 50719), cropS = num(raw, 50720);
  if (cropO && cropS) {
    x0 += Math.round(cropO[0]);
    y0 += Math.round(cropO[1]);
    cw = Math.min(Math.round(cropS[0]), W - x0);
    ch = Math.min(Math.round(cropS[1]), H - y0);
  }

  // --- colour: camera → XYZ D50 → target RGB ---
  const neutralTag = num(main, 50728) ?? num(raw, 50728) ?? [1, 1, 1];
  const neutral: Vec3 = [neutralTag[0] || 1, neutralTag[1] || 1, neutralTag[2] || 1];
  const pick = (a: number, b: number) => {
    const m1 = num(main, a) ?? num(raw, a);
    const m2 = num(main, b) ?? num(raw, b);
    const i1 = ILLUM_K[num(main, 50778)?.[0] ?? 21] ?? 6504;
    const i2 = ILLUM_K[num(main, 50779)?.[0] ?? 21] ?? 6504;
    // Daylight-closest calibration (no per-shot CCT interpolation).
    if (m1?.length === 9 && m2?.length === 9) return (Math.abs(i2 - 6504) < Math.abs(i1 - 6504) ? m2 : m1) as Mat3;
    return (m1?.length === 9 ? m1 : m2?.length === 9 ? m2 : undefined) as Mat3 | undefined;
  };
  const fwd = pick(50964, 50965);
  const cm = pick(50721, 50722);
  let camToXyzD50: Mat3;
  let matrix: RawDecodeResult["info"]["matrix"];
  if (fwd) {
    // ForwardMatrix maps white-balanced camera RGB to XYZ D50.
    camToXyzD50 = mmul(fwd, [1 / neutral[0], 0, 0, 0, 1 / neutral[1], 0, 0, 0, 1 / neutral[2]]);
    matrix = "ForwardMatrix";
  } else if (cm) {
    const xyzFromCam = inv3(cm);
    const w = mul(xyzFromCam, neutral);
    const wn: Vec3 = [w[0] / w[1], 1, w[2] / w[1]];
    camToXyzD50 = mmul(bradford(wn, D50), mmul([1 / w[1], 0, 0, 0, 1 / w[1], 0, 0, 0, 1 / w[1]], xyzFromCam));
    matrix = "ColorMatrix";
  } else {
    // No calibration: treat data as linear sRGB-ish D65.
    camToXyzD50 = mmul(bradford(D65, D50), [0.4124, 0.3576, 0.1805, 0.2126, 0.7152, 0.0722, 0.0193, 0.1192, 0.9505]);
    matrix = "Identity";
  }
  const xyzD50ToP3 = mmul(XYZ_TO_P3, bradford(D50, D65));
  const camToP3 = mmul(xyzD50ToP3, camToXyzD50);

  const be = (num(main, 50730) ?? num(raw, 50730))?.[0] ?? 0;
  const gain = Math.pow(2, be);

  // --- tone curve: ProfileToneCurve (pairs) or a gentle default S ---
  const ptc = num(main, 50940) ?? num(raw, 50940);
  const LUT_N = 4096;
  const tone = new Float32Array(LUT_N + 1);
  if (ptc && ptc.length >= 4) {
    const xs: number[] = [], ys: number[] = [];
    for (let i = 0; i + 1 < ptc.length; i += 2) {
      xs.push(ptc[i]);
      ys.push(ptc[i + 1]);
    }
    for (let i = 0, j = 0; i <= LUT_N; i++) {
      const x = i / LUT_N;
      while (j < xs.length - 2 && xs[j + 1] < x) j++;
      const t = Math.min(1, Math.max(0, (x - xs[j]) / Math.max(1e-9, xs[j + 1] - xs[j])));
      tone[i] = ys[j] + (ys[j + 1] - ys[j]) * t;
    }
  } else {
    for (let i = 0; i <= LUT_N; i++) {
      const y = srgbEncode(i / LUT_N);
      const s = y * y * (3 - 2 * y);
      tone[i] = y + 0.14 * (s - y); // encoded-domain output
    }
  }
  const toneEncoded = !(ptc && ptc.length >= 4);

  // --- integer box downsample in linear light ---
  const k = Math.max(1, Math.ceil(Math.max(cw, ch) / opts.maxEdge));
  const ow = Math.floor(cw / k);
  const oh = Math.floor(ch / k);
  const rgba = new Uint8ClampedArray(ow * oh * 4);
  const inv = 1 / (k * k);
  const toSrgb = opts.gamut === "srgb";
  const lutAt = (v: number) => {
    const f = Math.min(1, Math.max(0, v)) * LUT_N;
    const i = f | 0;
    return i >= LUT_N ? tone[LUT_N] : tone[i] + (tone[i + 1] - tone[i]) * (f - i);
  };
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };

  for (let oy = 0; oy < oh; oy++) {
    for (let ox = 0; ox < ow; ox++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < k; dy++) {
        const y = y0 + oy * k + dy;
        for (let dx = 0; dx < k; dx++) {
          const x = x0 + ox * k + dx;
          r += read(x, y, 0);
          g += read(x, y, 1);
          b += read(x, y, 2);
        }
      }
      const cam: Vec3 = [
        Math.max(0, (r * inv - black[0]) * scale[0]),
        Math.max(0, (g * inv - black[1]) * scale[1]),
        Math.max(0, (b * inv - black[2]) * scale[2]),
      ];
      let p = mul(camToP3, cam);
      p = [p[0] * gain, p[1] * gain, p[2] * gain];
      // Source brightness = white-balanced camera peak; anything the matrix adds above it is rolled off.
      const peak = Math.max(cam[0] / neutral[0], cam[1] / neutral[1], cam[2] / neutral[2]) * gain;
      p = gamutMap(p, peak);
      if (toSrgb) p = gamutMap(mul(P3_TO_SRGB, p), Math.max(p[0], p[1], p[2]));
      const o = (oy * ow + ox) * 4;
      for (let c = 0; c < 3; c++) {
        const enc = toneEncoded ? lutAt(p[c]) : srgbEncode(lutAt(p[c]));
        rgba[o + c] = enc * 255 + (rnd() - 0.5); // triangular-ish dither: no 8-bit banding
      }
      rgba[o + 3] = 255;
    }
  }

  return {
    width: ow,
    height: oh,
    rgba,
    gamut: opts.gamut,
    orientation: num(main, 274)?.[0] ?? 1,
    info: {
      sensorWidth: W,
      sensorHeight: H,
      bitsPerSample: bps,
      compression,
      matrix,
      baselineExposure: be,
      toneCurve: toneEncoded ? "Default" : "Profile",
      downsample: k,
    },
  };
}
