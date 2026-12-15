/**
 * Smart aspect-ratio canvas fill — delivering a landscape frame into a
 * 9:16 / 4:5 / 1:1 container without amputating the composition.
 *   ambient : dominant-palette blurred backdrop + full-width image
 *   matte   : archival gallery border with optional EXIF stamp
 *   crop    : centre crop to fill
 * The photographic pixels are always Lanczos3-resampled at their final size.
 */
import type { PlatformSpec } from "./smartCompressor";

export type FillMode = "ambient" | "matte" | "crop";
export type Resizer = (img: ImageData, w: number, h: number) => Promise<{ image: ImageData; method: string }>;

export interface ComposeOptions {
  mode: FillMode;
  matteTone: "light" | "dark";
  stamp?: string;
  palette?: string[];
  monoFont?: string;
}

export interface Composition {
  image: ImageData;
  resample: string;
  mode: FillMode | "fit";
  /** Where the photo landed: `rect` in output pixels, `crop` = the part used, normalised to the graded frame. */
  foreground: { rect: { x: number; y: number; w: number; h: number }; crop: { x: number; y: number; w: number; h: number } };
}

const WHOLE = { x: 0, y: 0, w: 1, h: 1 };
/** Normalised centre crop. */
const centred = (w: number, h: number) => ({ x: (1 - w) / 2, y: (1 - h) / 2, w, h });

function toCanvas(img: ImageData): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(img, 0, 0);
  return c;
}

function crop(img: ImageData, x: number, y: number, w: number, h: number): ImageData {
  const c = toCanvas(img);
  return c.getContext("2d")!.getImageData(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

export function outputSize(img: { width: number; height: number }, p: PlatformSpec): { w: number; h: number } {
  if (p.frame) return p.frame;
  if (p.fitWidth) {
    const aspect = Math.min(1.91, Math.max(0.8, img.width / img.height));
    const w = Math.min(p.fitWidth, img.width);
    return { w, h: Math.round(w / aspect) };
  }
  const edge = p.longEdge ?? 2048;
  const s = Math.min(1, edge / Math.max(img.width, img.height)); // never upscale
  return { w: Math.round(img.width * s), h: Math.round(img.height * s) };
}

export async function composeForPlatform(
  graded: ImageData,
  platform: PlatformSpec,
  opts: ComposeOptions,
  resize: Resizer,
): Promise<Composition> {
  const { w: W, h: H } = outputSize(graded, platform);
  if (!platform.frame) {
    // Native aspect: centre-crop only if outside IG's accepted 4:5‥1.91:1 range.
    const a = graded.width / graded.height;
    const target = W / H;
    let src = graded;
    let used = WHOLE;
    if (Math.abs(a - target) / target > 0.005) {
      let cw = graded.width;
      let ch = graded.height;
      if (a > target) cw = ch * target;
      else ch = cw / target;
      src = crop(graded, (graded.width - cw) / 2, (graded.height - ch) / 2, cw, ch);
      used = centred(cw / graded.width, ch / graded.height);
    }
    const r = await resize(src, W, H);
    return { image: r.image, resample: r.method, mode: "fit", foreground: { rect: { x: 0, y: 0, w: W, h: H }, crop: used } };
  }

  const srcAspect = graded.width / graded.height;
  const dstAspect = W / H;
  const nearlySame = Math.abs(srcAspect - dstAspect) / dstAspect < 0.015;

  if (opts.mode === "crop" || nearlySame) {
    let cw = graded.width;
    let ch = graded.height;
    if (srcAspect > dstAspect) cw = ch * dstAspect;
    else ch = cw / dstAspect;
    const region = crop(graded, (graded.width - cw) / 2, (graded.height - ch) / 2, cw, ch);
    const r = await resize(region, W, H);
    return {
      image: r.image,
      resample: r.method,
      mode: "crop",
      foreground: { rect: { x: 0, y: 0, w: W, h: H }, crop: centred(cw / graded.width, ch / graded.height) },
    };
  }

  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const ctx = out.getContext("2d", { colorSpace: "srgb" } as CanvasRenderingContext2DSettings)!;
  ctx.imageSmoothingQuality = "high";

  if (opts.mode === "ambient") {
    // Backdrop: cover-scaled, heavily blurred, tinted with the dominant swatch.
    const src = toCanvas(graded);
    const tiny = document.createElement("canvas");
    tiny.width = 48;
    tiny.height = Math.max(1, Math.round(48 / dstAspect));
    const tctx = tiny.getContext("2d")!;
    const s = Math.max(tiny.width / graded.width, tiny.height / graded.height);
    tctx.drawImage(src, (tiny.width - graded.width * s) / 2, (tiny.height - graded.height * s) / 2, graded.width * s, graded.height * s);
    ctx.save();
    if ("filter" in ctx) ctx.filter = "blur(28px) saturate(1.15) brightness(0.78)";
    ctx.drawImage(tiny, -W * 0.08, -H * 0.08, W * 1.16, H * 1.16);
    ctx.restore();
    const tint = opts.palette?.[0];
    if (tint) {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, `${tint}55`);
      g.addColorStop(0.5, `${tint}10`);
      g.addColorStop(1, `${tint}66`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    let fw = W;
    let fh = Math.round(fw / srcAspect);
    if (fh > H) {
      fh = H;
      fw = Math.round(fh * srcAspect);
    }
    const fitted = (await resize(graded, fw, fh)).image;
    const x = Math.round((W - fw) / 2);
    const y = Math.round((H - fh) / 2);
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 60;
    ctx.shadowOffsetY = 18;
    ctx.fillStyle = "#000";
    ctx.fillRect(x, y, fw, fh);
    ctx.restore();
    ctx.putImageData(fitted, x, y);
    return { image: ctx.getImageData(0, 0, W, H), resample: "Lanczos3 · ambient fill", mode: "ambient", foreground: { rect: { x, y, w: fw, h: fh }, crop: WHOLE } };
  }

  // Gallery matte.
  const paper = opts.matteTone === "light" ? "#F4F1EA" : "#0D0D0F";
  const ink = opts.matteTone === "light" ? "rgba(24,24,27,0.62)" : "rgba(228,228,231,0.58)";
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);
  const margin = Math.round(W * 0.075);
  const maxW = W - margin * 2;
  const maxH = H - margin * 2 - (opts.stamp ? 90 : 0);
  let fw = maxW;
  let fh = Math.round(fw / srcAspect);
  if (fh > maxH) {
    fh = maxH;
    fw = Math.round(fh * srcAspect);
  }
  const fitted = (await resize(graded, fw, fh)).image;
  const x = Math.round((W - fw) / 2);
  // Optical centre sits slightly above geometric centre.
  const y = Math.round((H - fh) / 2 - (opts.stamp ? 36 : H * 0.02));
  ctx.putImageData(fitted, x, y);
  ctx.strokeStyle = opts.matteTone === "light" ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  ctx.strokeRect(x - 0.5, y - 0.5, fw + 1, fh + 1);
  if (opts.stamp) {
    ctx.fillStyle = ink;
    ctx.font = `500 22px ${opts.monoFont || "ui-monospace, monospace"}`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText(opts.stamp.toUpperCase(), x, y + fh + 34);
    ctx.textAlign = "right";
    ctx.fillText("KROMA // LABS", x + fw, y + fh + 34);
  }
  return { image: ctx.getImageData(0, 0, W, H), resample: "Lanczos3 · gallery matte", mode: "matte", foreground: { rect: { x, y, w: fw, h: fh }, crop: WHOLE } };
}

/** Dominant palette by 4-bit-per-channel bucketing, de-duplicated in RGB distance. */
export function extractPalette(img: ImageData, count = 5): string[] {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    const b = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    b.n++;
    b.r += d[i];
    b.g += d[i + 1];
    b.b += d[i + 2];
    buckets.set(key, b);
  }
  const ranked = [...buckets.values()]
    .map((b) => {
      const r = b.r / b.n, g = b.g / b.n, bl = b.b / b.n;
      const sat = (Math.max(r, g, bl) - Math.min(r, g, bl)) / 255;
      return { r, g, b: bl, score: b.n * (0.6 + sat) };
    })
    .sort((a, b) => b.score - a.score);
  const picked: { r: number; g: number; b: number }[] = [];
  for (const c of ranked) {
    if (picked.every((p) => Math.hypot(p.r - c.r, p.g - c.g, p.b - c.b) > 48)) picked.push(c);
    if (picked.length >= count) break;
  }
  const hex = (v: number) => Math.round(v).toString(16).padStart(2, "0");
  return picked.map((c) => `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`);
}

export function exifStamp(t?: {
  device?: string;
  focal35?: number;
  focalLength?: number;
  aperture?: number;
  shutter?: string;
  iso?: number;
}): string | undefined {
  if (!t) return undefined;
  const parts = [
    t.device,
    t.focal35 ? `${t.focal35}mm` : t.focalLength ? `${Math.round(t.focalLength)}mm` : undefined,
    t.aperture ? `ƒ/${t.aperture.toFixed(t.aperture < 10 ? 1 : 0)}` : undefined,
    t.shutter,
    t.iso ? `ISO ${t.iso}` : undefined,
  ].filter(Boolean);
  return parts.length ? parts.join("  ·  ") : undefined;
}
