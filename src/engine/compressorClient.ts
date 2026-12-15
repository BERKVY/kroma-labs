/**
 * Main-thread facade for the codec worker. If module workers are unavailable
 * (very old Safari) we degrade to `browser-image-compression`, which runs its
 * own size-targeted loop.
 */
import type { WorkerRequest, WorkerResponse } from "./compress.worker";
import type { OutputFormat, SearchStep } from "./smartCompressor";
import { ssim } from "./ssim";

export interface OptimizeResult {
  blob: Blob;
  quality: number;
  steps: SearchStep[];
  ssim: number;
  encoder: string;
  overBudget: boolean;
}

type Pending = {
  resolve: (r: WorkerResponse) => void;
  reject: (e: Error) => void;
  onStep?: (s: SearchStep) => void;
};

let worker: Worker | null = null;
let workerFailed = false;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (workerFailed) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./compress.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      const p = pending.get(msg.id);
      if (!p) return;
      if (msg.type === "step") return p.onStep?.(msg.step);
      pending.delete(msg.id);
      if (msg.type === "error") p.reject(new Error(msg.message));
      else p.resolve(msg);
    };
    worker.onerror = (e) => {
      workerFailed = true;
      for (const p of pending.values()) p.reject(new Error(e.message || "Codec worker crashed"));
      pending.clear();
      worker = null;
    };
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

function call(req: DistributiveOmit<WorkerRequest, "id">, transfer: Transferable[], onStep?: (s: SearchStep) => void) {
  const w = getWorker();
  if (!w) return Promise.reject(new Error("worker-unavailable"));
  const id = ++seq;
  return new Promise<WorkerResponse>((resolve, reject) => {
    pending.set(id, { resolve, reject, onStep });
    w.postMessage({ ...req, id }, transfer);
  });
}

const cloneImage = (img: ImageData) => new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);

/** Lanczos3 resample (WASM, linear-light). */
export async function lanczosResize(img: ImageData, width: number, height: number): Promise<{ image: ImageData; method: string }> {
  width = Math.max(1, Math.round(width));
  height = Math.max(1, Math.round(height));
  if (img.width === width && img.height === height) return { image: img, method: "None (1:1)" };
  try {
    const copy = cloneImage(img);
    const r = await call({ type: "resize", image: copy, width, height }, [copy.data.buffer]);
    if (r.type === "resized") return { image: r.image, method: r.method };
    throw new Error("unexpected");
  } catch {
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    c.getContext("2d")!.putImageData(img, 0, 0);
    const d = document.createElement("canvas");
    d.width = width;
    d.height = height;
    const ctx = d.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(c, 0, 0, width, height);
    return { image: ctx.getImageData(0, 0, width, height), method: "Canvas high-quality (fallback)" };
  }
}

/** Single-component JPEG (gain maps). Needs the codec worker. */
export async function encodeGray(pixels: Uint8ClampedArray, width: number, height: number, quality: number): Promise<ArrayBuffer> {
  const r = await call({ type: "gray", pixels, width, height, quality }, []);
  if (r.type !== "gray") throw new Error("unexpected");
  return r.data;
}

export async function optimize(
  img: ImageData,
  o: {
    format: OutputFormat;
    maxBytes: number;
    sharpen: boolean;
    /** Shadow-weighted 1.5 % micro-grain against banding (off by default). */
    dither?: boolean;
    exif: Uint8Array | null;
    minQuality?: number;
    maxQuality?: number;
    onStep?: (s: SearchStep) => void;
  },
): Promise<OptimizeResult> {
  const mime = o.format === "jpeg" ? "image/jpeg" : "image/webp";
  try {
    const copy = cloneImage(img);
    const r = await call(
      {
        type: "optimize",
        image: copy,
        format: o.format,
        maxBytes: o.maxBytes,
        minQuality: o.minQuality ?? 40,
        maxQuality: o.maxQuality ?? 96,
        sharpen: o.sharpen,
        dither: o.dither ?? false,
        exif: o.exif,
      },
      [copy.data.buffer],
      o.onStep,
    );
    if (r.type !== "optimized") throw new Error("unexpected");
    return {
      blob: new Blob([r.data], { type: mime }),
      quality: r.quality,
      steps: r.steps,
      ssim: r.ssim,
      encoder: r.encoder,
      overBudget: r.overBudget,
    };
  } catch (err) {
    if (err instanceof Error && err.message !== "worker-unavailable") throw err;
    return fallbackOptimize(img, mime, o.maxBytes);
  }
}

async function fallbackOptimize(img: ImageData, mime: string, maxBytes: number): Promise<OptimizeResult> {
  const imageCompression = (await import("browser-image-compression")).default;
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(img, 0, 0);
  const png = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), "image/png"));
  const file = new File([png], "frame.png", { type: "image/png" });
  const out = await imageCompression(file, {
    maxSizeMB: maxBytes / (1024 * 1024),
    maxWidthOrHeight: Math.max(img.width, img.height),
    fileType: mime,
    initialQuality: 0.95,
    useWebWorker: true,
    alwaysKeepResolution: true,
  });
  const bmp = await createImageBitmap(out);
  const d = document.createElement("canvas");
  d.width = bmp.width;
  d.height = bmp.height;
  const ctx = d.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0);
  const decoded = ctx.getImageData(0, 0, d.width, d.height);
  return {
    blob: out,
    quality: NaN,
    steps: [],
    ssim: ssim(img, decoded),
    encoder: "browser-image-compression (fallback)",
    overBudget: out.size > maxBytes,
  };
}
