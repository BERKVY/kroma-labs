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

/** Light output sharpening to pre-compensate for the downscale (3×3 unsharp). */
export function outputSharpen(img: ImageData, amount = 0.35): ImageData {
  const { width: w, height: h, data: s } = img;
  const out = new Uint8ClampedArray(s.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const n = ((y > 0 ? y - 1 : y) * w + x) * 4;
      const so = ((y < h - 1 ? y + 1 : y) * w + x) * 4;
      const e = (y * w + (x < w - 1 ? x + 1 : x)) * 4;
      const wv = (y * w + (x > 0 ? x - 1 : x)) * 4;
      for (let c = 0; c < 3; c++) {
        const blur = (s[n + c] + s[so + c] + s[e + c] + s[wv + c]) * 0.25;
        out[i + c] = s[i + c] + (s[i + c] - blur) * amount;
      }
      out[i + 3] = 255;
    }
  }
  return new ImageData(out, w, h);
}

export function formatBytes(n: number): string {
  if (n >= MB) return `${(n / MB).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}
