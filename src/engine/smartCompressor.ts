/**
 * Smart Anti-Compression — platform specs + Binary Search Quality Optimizer.
 *
 * Instagram / X re-encode any upload that is oversized (pixels *or* bytes).
 * We deliver at the platform's exact pixel sweet-spot and search for the
 * highest encoder quality whose output stays under the platform's byte
 * threshold, so the server passes the file through instead of crushing it.
 *
 * This module is pure (no DOM / Worker references) so it runs inside
 * `compress.worker.ts` and in unit contexts alike.
 */

export type PlatformId = "ig-story" | "ig-portrait" | "ig-square" | "ig-reels" | "tiktok" | "x";

export interface PlatformSpec {
  id: PlatformId;
  label: string;
  short: string;
  /** Exact output frame; `null` = fit long edge. */
  frame: { w: number; h: number } | null;
  longEdge?: number;
  /** Free-aspect delivery: fixed width, native aspect (clamped to IG's 4:5‥1.91:1). */
  fitWidth?: number;
  aspectLabel: string;
  maxBytes: number;
  safeZone: "story" | "reels" | "tiktok" | null;
  supportsVideo: boolean;
}

export const MB = 1024 * 1024;

export const PLATFORMS: PlatformSpec[] = [
  {
    id: "ig-story",
    label: "IG Story",
    short: "Story",
    frame: { w: 1080, h: 1920 },
    aspectLabel: "9:16 · 1080×1920",
    maxBytes: 2.4 * MB,
    safeZone: "story",
    supportsVideo: true,
  },
  {
    id: "ig-portrait",
    label: "IG Feed 4:5",
    short: "4:5",
    frame: { w: 1080, h: 1350 },
    aspectLabel: "4:5 · 1080×1350",
    maxBytes: 8 * MB,
    safeZone: null,
    supportsVideo: false,
  },
  {
    id: "ig-square",
    label: "IG Square",
    short: "1:1",
    frame: { w: 1080, h: 1080 },
    aspectLabel: "1:1 · 1080×1080",
    maxBytes: 8 * MB,
    safeZone: null,
    supportsVideo: false,
  },
  {
    id: "ig-reels",
    label: "Reels",
    short: "Reels",
    frame: { w: 1080, h: 1920 },
    aspectLabel: "9:16 · 1080p60 H.264",
    maxBytes: 2.4 * MB,
    safeZone: "reels",
    supportsVideo: true,
  },
  {
    id: "tiktok",
    label: "TikTok",
    short: "TikTok",
    frame: { w: 1080, h: 1920 },
    aspectLabel: "9:16 · 1080×1920",
    maxBytes: 8 * MB,
    safeZone: "tiktok",
    supportsVideo: true,
  },
  {
    id: "x",
    label: "X / Twitter",
    short: "X",
    frame: null,
    longEdge: 2048,
    aspectLabel: "Fit · 2048px long edge",
    maxBytes: 5 * MB,
    safeZone: null,
    supportsVideo: true,
  },
];

export const platformById = (id: PlatformId) => PLATFORMS.find((p) => p.id === id) ?? PLATFORMS[0];

/** Aspect lock off → keep the photo's own aspect at the platform's delivery width. */
export function resolvePlatform(id: PlatformId, aspectLock: boolean): PlatformSpec {
  const p = platformById(id);
  if (aspectLock || !p.frame || p.id === "ig-story" || p.id === "ig-reels" || p.id === "tiktok") return p;
  return { ...p, frame: null, fitWidth: p.frame.w, aspectLabel: `Native aspect · ${p.frame.w}px wide` };
}

export type OutputFormat = "jpeg" | "webp";

export interface SearchStep {
  quality: number;
  bytes: number;
  fits: boolean;
}

export interface SearchResult {
  quality: number;
  data: ArrayBuffer;
  steps: SearchStep[];
  overBudget: boolean;
}

export interface SearchOptions {
  encode: (quality: number) => Promise<ArrayBuffer>;
  maxBytes: number;
  minQuality?: number;
  maxQuality?: number;
  /** Search resolution in quality units. MozJPEG is integer-only, WebP accepts floats. */
  precision?: number;
  integer?: boolean;
  onStep?: (s: SearchStep) => void;
}

/**
 * Binary search for the highest quality with `bytes <= maxBytes`.
 * Encoded size is monotonic in quality for both MozJPEG and libwebp, so the
 * search converges in ⌈log2(range / precision)⌉ encodes (≈7 for 40‥98 @ 0.5).
 */
export async function binarySearchQuality(o: SearchOptions): Promise<SearchResult> {
  const lo0 = o.minQuality ?? 40;
  const hi0 = o.maxQuality ?? 96;
  const precision = o.integer ? 1 : (o.precision ?? 0.2);
  const steps: SearchStep[] = [];
  const attempt = async (q: number) => {
    const data = await o.encode(q);
    const s = { quality: q, bytes: data.byteLength, fits: data.byteLength <= o.maxBytes };
    steps.push(s);
    o.onStep?.(s);
    return { data, fits: s.fits };
  };

  // Fast path: the ceiling already fits — never spend bytes past it.
  const top = await attempt(hi0);
  if (top.fits) return { quality: hi0, data: top.data, steps, overBudget: false };

  const floor = await attempt(lo0);
  if (!floor.fits) return { quality: lo0, data: floor.data, steps, overBudget: true };

  let lo = lo0;
  let hi = hi0;
  let best = { q: lo0, data: floor.data };
  while (hi - lo > precision) {
    let mid = (lo + hi) / 2;
    if (o.integer) mid = Math.floor(mid);
    else mid = Math.round(mid * 10) / 10;
    if (mid <= lo || mid >= hi) break;
    const r = await attempt(mid);
    if (r.fits) {
      lo = mid;
      best = { q: mid, data: r.data };
    } else {
      hi = mid;
    }
  }
  return { quality: best.q, data: best.data, steps, overBudget: false };
}

/**
 * Output sharpening to pre-compensate for the platform's downscale: a true
 * Gaussian unsharp mask, applied to luma only so edges don't pick up colour.
 */
export function outputSharpen(img: ImageData, amount = 0.18, sigma = 0.6): ImageData {
  const { width: w, height: h, data: s } = img;
  const luma = new Float32Array(w * h);
  for (let i = 0; i < luma.length; i++) luma[i] = 0.2126 * s[i * 4] + 0.7152 * s[i * 4 + 1] + 0.0722 * s[i * 4 + 2];
  const blur = gaussian(luma, w, h, sigma);
  const out = new Uint8ClampedArray(s.length);
  for (let i = 0; i < luma.length; i++) {
    const d = (luma[i] - blur[i]) * amount;
    for (let c = 0; c < 3; c++) out[i * 4 + c] = s[i * 4 + c] + d;
    out[i * 4 + 3] = 255;
  }
  return new ImageData(out, w, h);
}

/** Separable Gaussian, edges clamped. */
function gaussian(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.ceil(sigma * 3);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b);
  const pass = (from: Float32Array, horizontal: boolean) => {
    const to = new Float32Array(from.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = 0;
        for (let t = -r; t <= r; t++) {
          const at = horizontal ? y * w + Math.min(w - 1, Math.max(0, x + t)) : Math.min(h - 1, Math.max(0, y + t)) * w + x;
          v += from[at] * k[t + r];
        }
        to[y * w + x] = v / sum;
      }
    return to;
  };
  return pass(pass(src, true), false);
}

/**
 * Night dither: triangular-PDF luma micro-grain that breaks up the 8-bit bands
 * a platform's encoder carves into dark skies. Only smooth shadows get it:
 * it fades out by the midtones, over texture, and in true black.
 */
export function nightDither(img: ImageData, amount = 0.015): ImageData {
  const { width: w, height: h, data: s } = img;
  const out = new Uint8ClampedArray(s);
  const luma = (x: number, y: number) => {
    const i = ((y < h ? y : Math.max(0, y - 4)) * w + (x < w ? x : Math.max(0, x - 4))) * 4; // mirror at the far edges
    return 0.2126 * s[i] + 0.7152 * s[i + 1] + 0.0722 * s[i + 2];
  };
  const fade = (v: number, from: number, to: number) => {
    const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
    return 1 - t * t * (3 - 2 * t);
  };
  // Seeded (mulberry32), so the same export gives the same bytes.
  let seed = 0x4b524f4d;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const l = luma(x, y);
      const noise = rand() - rand(); // triangular, −1..1
      const shadow = fade(l / 255, 0.22, 0.5) * (1 - fade(l / 255, 0.004, 0.03));
      if (shadow === 0) continue;
      const texture = Math.max(Math.abs(luma(x + 2, y) - l), Math.abs(luma(x, y + 2) - l));
      const d = noise * amount * 255 * shadow * fade(texture, 4, 16);
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) out[i + c] = Math.round(s[i + c] + d);
    }
  return new ImageData(out, w, h);
}

export function formatBytes(n: number): string {
  if (n >= MB) return `${(n / MB).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}
