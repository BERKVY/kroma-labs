/**
 * KROMA // LABS — 2D canvas fallback renderer.
 *
 * Used when WebGL2 is unavailable, blocked, or its context was lost and has
 * not been restored yet. It approximates the global tone/colour controls with
 * CSS canvas filters so the frame, histogram and preset thumbs never go blank.
 * Export still requires the GPU pipeline.
 */
import type { GradeParams } from "./params";
import { computeHistogram, PREVIEW_MAX_EDGE, type Histogram } from "./webglPipeline";

export type FallbackSource = CanvasImageSource;

/** Approximate the grade with CSS filters (exposure, contrast, saturation, warmth). */
export function cssFilterFor(p: GradeParams): string {
  const brightness = Math.pow(2, p.exposure) * (1 + (p.shadows + p.highlights) / 800);
  const contrast = Math.max(0, 1 + p.contrast / 160 + p.dehaze / 400);
  const saturate = Math.max(0, 1 + p.saturation / 100 + p.vibrance / 200);
  const parts = [`brightness(${brightness.toFixed(3)})`, `contrast(${contrast.toFixed(3)})`, `saturate(${saturate.toFixed(3)})`];
  if (p.temperature > 0) parts.push(`sepia(${(p.temperature / 400).toFixed(3)})`);
  if (p.temperature < 0) parts.push(`hue-rotate(${(p.temperature / 10).toFixed(1)}deg)`);
  return parts.join(" ");
}

function drawInto(canvas: HTMLCanvasElement, src: FallbackSource, w: number, h: number, params: GradeParams, maxEdge: number) {
  const s = Math.min(1, maxEdge / Math.max(w, h, 1));
  const cw = Math.max(1, Math.round(w * s));
  const ch = Math.max(1, Math.round(h * s));
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: false })!;
  ctx.save();
  ctx.clearRect(0, 0, cw, ch);
  ctx.filter = cssFilterFor(params);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, cw, ch);
  ctx.restore();
  return ctx;
}

/** Paint the (approximately graded) frame into the on-screen fallback canvas. */
export function drawFallback(canvas: HTMLCanvasElement, src: FallbackSource, w: number, h: number, params: GradeParams) {
  drawInto(canvas, src, w, h, params, PREVIEW_MAX_EDGE);
}

/** Histogram + 256px proxy from any drawable (used by the fallback path). */
export function histogramFrom(src: FallbackSource, w: number, h: number): { hist: Histogram; proxy: ImageData } {
  const s = 256 / Math.max(w, h, 1);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  const proxy = ctx.getImageData(0, 0, c.width, c.height);
  return { hist: computeHistogram(proxy), proxy };
}

/** Preset thumbnail without the GPU. */
export function fallbackThumb(src: FallbackSource, w: number, h: number, params: GradeParams, edge = 168): string {
  const c = document.createElement("canvas");
  drawInto(c, src, w, h, params, edge);
  return c.toDataURL("image/jpeg", 0.8);
}
