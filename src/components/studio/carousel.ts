"use client";

/**
 * Seamless Instagram carousel: one wide frame → N swipeable 1080×1350 (4:5)
 * slides. The crop is resampled once (Lanczos3) to exactly N·1080 × 1350 and
 * cut on integer pixel columns, so neighbouring slides share no pixels and
 * leave no gap — the panorama re-joins perfectly while swiping.
 */
import { lanczosResize, optimize } from "@/engine/compressorClient";
import { buildExif } from "@/engine/exifWriter";
import { MB } from "@/engine/smartCompressor";
import { activeItem, getEngine, store, type MediaItem } from "./store";
import { commitParams, downloadBlob, stamp, zipResults } from "./actions";
import { brushMaskFor, gateParams } from "./labs";

export const SLIDE_W = 1080;
export const SLIDE_H = 1350;

export interface CarouselPlan {
  slides: number;
  /** Crop rectangle in source pixels. */
  crop: { x: number; y: number; w: number; h: number };
  /** Which axis has slack for the position slider. */
  axis: "x" | "y" | null;
}

/** Best slide count for an aspect ratio: each slide is 0.8 wide per 1 tall. */
export const suggestSlides = (aspect: number) => Math.min(4, Math.max(2, Math.round(aspect / 0.8)));

export function planCarousel(w: number, h: number, slides: number, position = 0.5): CarouselPlan {
  const target = (slides * SLIDE_W) / SLIDE_H;
  const src = w / h;
  if (src >= target) {
    const cw = Math.round(h * target);
    return { slides, crop: { x: Math.round((w - cw) * position), y: 0, w: cw, h }, axis: cw < w ? "x" : null };
  }
  const ch = Math.round(w / target);
  return { slides, crop: { x: 0, y: Math.round((h - ch) * position), w, h: ch }, axis: ch < h ? "y" : null };
}

export interface CarouselSlide {
  index: number;
  blob: Blob;
  url: string;
  bytes: number;
  quality: number;
  ssim: number | null;
}

function cropImageData(img: ImageData, r: CarouselPlan["crop"]): ImageData {
  if (r.x === 0 && r.y === 0 && r.w === img.width && r.h === img.height) return img;
  const out = new ImageData(r.w, r.h);
  for (let y = 0; y < r.h; y++) {
    const s = ((r.y + y) * img.width + r.x) * 4;
    out.data.set(img.data.subarray(s, s + r.w * 4), y * r.w * 4);
  }
  return out;
}

function sliceColumns(pano: ImageData, i: number): ImageData {
  const out = new ImageData(SLIDE_W, SLIDE_H);
  for (let y = 0; y < SLIDE_H; y++) {
    const s = (y * pano.width + i * SLIDE_W) * 4;
    out.data.set(pano.data.subarray(s, s + SLIDE_W * 4), y * SLIDE_W * 4);
  }
  return out;
}

/** Graded preview of the active frame (for the dialog), at most `edge` px. */
export function gradedPreview(edge = 1600): { url: string; w: number; h: number } | null {
  const engine = getEngine();
  const item = activeItem(store.get());
  if (!engine || !item?.source || item.kind !== "image") return null;
  const s = Math.min(1, edge / Math.max(item.width, item.height));
  const w = Math.round(item.width * s);
  const h = Math.round(item.height * s);
  const img = engine.renderToImageData(w, h, { params: gateParams(store.get().params, store.get()) });
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.putImageData(img, 0, 0);
  engine.render();
  return { url: c.toDataURL("image/jpeg", 0.9), w, h };
}

export async function exportCarousel(
  plan: CarouselPlan,
  opts: { onProgress: (label: string, ratio: number) => void },
): Promise<{ slides: CarouselSlide[]; zip: Blob; zipName: string }> {
  const engine = getEngine();
  commitParams();
  const s = store.get();
  const item = activeItem(s) as MediaItem | null;
  if (!engine || !item?.source || item.kind !== "image") throw new Error("Open a photo first");
  const panoW = plan.slides * SLIDE_W;

  opts.onProgress("Rendering grade", 0.05);
  engine.setSource(item.source, item.width, item.height);
  engine.setBrushMask(brushMaskFor(item.id, s));
  const graded = engine.renderToImageData(item.width, item.height, {
    params: gateParams(item.params, s),
    grainRes: [Math.round((panoW * item.width) / plan.crop.w), Math.round((SLIDE_H * item.height) / plan.crop.h)],
  });
  engine.render();

  opts.onProgress("Lanczos3 → " + panoW + "×" + SLIDE_H, 0.2);
  const { image: pano } = await lanczosResize(cropImageData(graded, plan.crop), panoW, SLIDE_H);
  if (pano.width !== panoW || pano.height !== SLIDE_H) throw new Error("Resample size mismatch");

  const exif = buildExif({ telemetry: item.telemetry, stripGps: s.delivery.sanitize, stripSerials: s.delivery.sanitize });
  const custom = parseFloat(s.delivery.targetMB);
  const maxBytes = Number.isFinite(custom) && custom > 0.05 ? custom * MB : 8 * MB;
  const base = (s.delivery.fileName.trim() || item.name.replace(/\.[^.]+$/, "")).replace(/[^\w\-. ]+/g, "_");
  const slides: CarouselSlide[] = [];
  for (let i = 0; i < plan.slides; i++) {
    opts.onProgress(`Encoding slide ${i + 1}/${plan.slides}`, 0.3 + (0.65 * i) / plan.slides);
    const res = await optimize(sliceColumns(pano, i), {
      format: "jpeg",
      maxBytes,
      sharpen: s.delivery.sharpenOutput,
      dither: s.delivery.dither,
      exif,
    });
    slides.push({ index: i + 1, blob: res.blob, url: URL.createObjectURL(res.blob), bytes: res.blob.size, quality: res.quality, ssim: res.ssim });
  }
  opts.onProgress("Packing .zip", 0.97);
  const pad = String(plan.slides).length < 2 ? 2 : String(plan.slides).length;
  const zip = await zipResults(
    slides.map((sl) => ({ name: `${base}_carousel_${String(sl.index).padStart(pad, "0")}of${plan.slides}.jpg`, blob: sl.blob })),
  );
  const zipName = `${base}_KROMA_carousel_${plan.slides}x_${stamp()}.zip`;
  downloadBlob(zip, zipName);
  opts.onProgress("Done", 1);
  return { slides, zip, zipName };
}
