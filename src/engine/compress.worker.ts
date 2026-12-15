/// <reference lib="webworker" />
/**
 * Off-main-thread codec worker: Lanczos3 resampling (@jsquash/resize),
 * MozJPEG / libwebp encoding (@jsquash/jpeg, @jsquash/webp), binary-search
 * quality optimisation and SSIM scoring. Falls back to OffscreenCanvas codecs
 * if a WASM module cannot be instantiated.
 */
import { binarySearchQuality, nightDither, outputSharpen, type OutputFormat, type SearchStep } from "./smartCompressor";
import { ssim } from "./ssim";
import { insertExif } from "./exifWriter";

declare const self: DedicatedWorkerGlobalScope;

export type WorkerRequest =
  | { id: number; type: "resize"; image: ImageData; width: number; height: number }
  | {
      id: number;
      type: "optimize";
      image: ImageData;
      format: OutputFormat;
      maxBytes: number;
      minQuality: number;
      maxQuality: number;
      sharpen: boolean;
      dither: boolean;
      exif: Uint8Array | null;
    }
  | { id: number; type: "gray"; pixels: Uint8ClampedArray; width: number; height: number; quality: number };

export type WorkerResponse =
  | { id: number; type: "step"; step: SearchStep }
  | { id: number; type: "resized"; image: ImageData; method: string }
  | { id: number; type: "gray"; data: ArrayBuffer }
  | {
      id: number;
      type: "optimized";
      data: ArrayBuffer;
      quality: number;
      steps: SearchStep[];
      ssim: number;
      encoder: string;
      overBudget: boolean;
    }
  | { id: number; type: "error"; message: string };

type Codec = {
  encode: (img: ImageData, q: number) => Promise<ArrayBuffer>;
  decode: (buf: ArrayBuffer) => Promise<ImageData>;
  name: string;
};

const codecCache = new Map<OutputFormat, Codec>();

async function canvasDecode(buf: ArrayBuffer, type: string): Promise<ImageData> {
  const bmp = await createImageBitmap(new Blob([buf], { type }));
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, c.width, c.height);
}

function canvasCodec(format: OutputFormat): Codec {
  const type = format === "jpeg" ? "image/jpeg" : "image/webp";
  return {
    name: `Canvas ${format.toUpperCase()}`,
    encode: async (img, q) => {
      const c = new OffscreenCanvas(img.width, img.height);
      c.getContext("2d")!.putImageData(img, 0, 0);
      const blob = await c.convertToBlob({ type, quality: q / 100 });
      return blob.arrayBuffer();
    },
    decode: (buf) => canvasDecode(buf, type),
  };
}

async function getCodec(format: OutputFormat): Promise<Codec> {
  const cached = codecCache.get(format);
  if (cached) return cached;
  let codec: Codec;
  try {
    if (format === "jpeg") {
      const jpeg = await import("@jsquash/jpeg");
      codec = {
        name: "MozJPEG (WASM)",
        encode: (img, q) =>
          jpeg.encode(img, { quality: Math.round(q), progressive: true, optimize_coding: true }),
        decode: (buf) => jpeg.decode(buf),
      };
    } else {
      const webp = await import("@jsquash/webp");
      codec = {
        name: "libwebp (WASM)",
        encode: (img, q) => webp.encode(img, { quality: q, method: 4 }),
        decode: (buf) => canvasDecode(buf, "image/webp"),
      };
    }
    // Smoke-test so a broken WASM instantiation falls back immediately.
    await codec.encode(new ImageData(8, 8), 80);
  } catch {
    codec = canvasCodec(format);
  }
  codecCache.set(format, codec);
  return codec;
}

let resizeFn: typeof import("@jsquash/resize").default | null = null;

async function lanczos(img: ImageData, width: number, height: number): Promise<{ image: ImageData; method: string }> {
  if (img.width === width && img.height === height) return { image: img, method: "None (1:1)" };
  try {
    if (!resizeFn) resizeFn = (await import("@jsquash/resize")).default;
    const image = await resizeFn(img, {
      width,
      height,
      method: "lanczos3",
      premultiply: false,
      linearRGB: true,
      fitMethod: "stretch",
    });
    return { image, method: "Lanczos3 · linear light" };
  } catch {
    const src = new OffscreenCanvas(img.width, img.height);
    src.getContext("2d")!.putImageData(img, 0, 0);
    const dst = new OffscreenCanvas(width, height);
    const ctx = dst.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, width, height);
    return { image: ctx.getImageData(0, 0, width, height), method: "Canvas high-quality (fallback)" };
  }
}

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  try {
    if (req.type === "resize") {
      const { image, method } = await lanczos(req.image, req.width, req.height);
      post({ id: req.id, type: "resized", image, method }, [image.data.buffer]);
      return;
    }
    if (req.type === "gray") {
      const rgba = new ImageData(req.width, req.height);
      for (let i = 0; i < req.pixels.length; i++) rgba.data.fill(req.pixels[i], i * 4, i * 4 + 3)[i * 4 + 3] = 255;
      const jpeg = await import("@jsquash/jpeg");
      // color_space 1 = JCS_GRAYSCALE: a real single-component file.
      const data = await jpeg.encode(rgba, { quality: req.quality, progressive: false, color_space: 1 });
      post({ id: req.id, type: "gray", data }, [data]);
      return;
    }
    if (req.type === "optimize") {
      const codec = await getCodec(req.format);
      // Sharpen first: the grain must not be amplified by it.
      const sharp = req.sharpen ? outputSharpen(req.image) : req.image;
      const src = req.dither ? nightDither(sharp) : sharp;
      const result = await binarySearchQuality({
        encode: (q) => codec.encode(src, q),
        maxBytes: req.maxBytes - (req.exif ? req.exif.length + 16 : 0),
        minQuality: req.minQuality,
        maxQuality: req.maxQuality,
        integer: req.format === "jpeg",
        precision: 0.2,
        onStep: (step) => post({ id: req.id, type: "step", step }),
      });
      const decoded = await codec.decode(result.data);
      const score = ssim(src, decoded);
      const data =
        req.format === "jpeg" && req.exif ? insertExif(result.data, req.exif) : result.data;
      post(
        {
          id: req.id,
          type: "optimized",
          data,
          quality: result.quality,
          steps: result.steps,
          ssim: score,
          encoder: codec.name,
          overBudget: result.overBudget,
        },
        [data],
      );
    }
  } catch (err) {
    post({ id: req.id, type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
