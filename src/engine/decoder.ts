/**
 * Media decode + camera telemetry.
 *  - JPEG / PNG / WebP / AVIF: native `createImageBitmap` (EXIF orientation applied)
 *  - HEIC / HEIF: native where supported (Safari), else `heic2any` (libheif WASM)
 *  - Apple ProRAW / DNG: extracts the largest embedded full-size JPEG preview
 *  - Video: HTMLVideoElement (graded live in WebGL, encoded via ffmpeg.wasm)
 * Everything is rasterised into an sRGB 2D canvas, which is our working space.
 */

export interface Telemetry {
  make?: string;
  model?: string;
  device?: string;
  lens?: string;
  focalLength?: number;
  focal35?: number;
  aperture?: number;
  exposureTime?: number;
  shutter?: string;
  iso?: number;
  colorSpace?: string;
  iccProfile?: string;
  wideGamut: boolean;
  captured?: string;
  software?: string;
  gps?: { lat: number; lon: number };
  serials: string[];
  fieldCount: number;
}

export interface DecodedMedia {
  kind: "image" | "video";
  width: number;
  height: number;
  source: HTMLCanvasElement | HTMLVideoElement;
  thumb: string;
  telemetry: Telemetry;
  decoder: string;
  duration?: number;
}

export class DecodeError extends Error {}

const IMAGE_EXT = /\.(jpe?g|png|webp|avif|gif|bmp|tiff?|heic|heif|dng)$/i;
const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv)$/i;

export function classify(file: File): "image" | "video" | null {
  if (file.type.startsWith("video/") || VIDEO_EXT.test(file.name)) return "video";
  if (file.type.startsWith("image/") || IMAGE_EXT.test(file.name)) return "image";
  return null;
}

export function maxWorkingEdge(): number {
  if (typeof navigator === "undefined") return 6144;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const small = typeof window !== "undefined" && window.innerWidth < 1024;
  return small || mem <= 4 ? 4096 : 6144;
}

// ------------------------------------------------------------- telemetry --
export function formatShutter(t?: number): string | undefined {
  if (!t || !Number.isFinite(t)) return undefined;
  if (t >= 1) return `${t.toFixed(t >= 10 ? 0 : 1)}s`;
  return `1/${Math.round(1 / t)}s`;
}

export async function readTelemetry(file: File | Blob): Promise<Telemetry> {
  const empty: Telemetry = { wideGamut: false, serials: [], fieldCount: 0 };
  try {
    const exifr = (await import("exifr")).default;
    const t = (await exifr.parse(file, {
      tiff: true,
      exif: true,
      gps: true,
      icc: true,
      xmp: false,
      iptc: false,
      interop: false,
      ifd1: false,
      makerNote: false,
      userComment: false,
      mergeOutput: true,
      translateValues: true,
      reviveValues: true,
    })) as Record<string, unknown> | undefined;
    if (!t) return empty;
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    const make = str(t.Make);
    const model = str(t.Model);
    const profile = str(t.ProfileDescription) ?? str(t.ICCProfileDescription);
    const cs = t.ColorSpace;
    const colorSpace =
      cs === 1 || cs === "sRGB" ? "sRGB" : cs === 65535 || cs === "Uncalibrated" ? "Uncalibrated" : str(cs);
    const wide = /p3|display|2020|adobe|prophoto|wide/i.test(profile ?? "") || colorSpace === "Uncalibrated";
    const serials = ["BodySerialNumber", "LensSerialNumber", "SerialNumber", "CameraSerialNumber"]
      .map((k) => str(t[k]) ?? (typeof t[k] === "number" ? String(t[k]) : undefined))
      .filter(Boolean) as string[];
    const lat = num(t.latitude);
    const lon = num(t.longitude);
    const date = t.DateTimeOriginal ?? t.CreateDate;
    const exposureTime = num(t.ExposureTime);
    return {
      make,
      model,
      device: model ? (make && !model.toLowerCase().startsWith(make.toLowerCase()) ? `${make} ${model}` : model) : make,
      lens: str(t.LensModel) ?? str(t.Lens),
      focalLength: num(t.FocalLength),
      focal35: num(t.FocalLengthIn35mmFormat),
      aperture: num(t.FNumber),
      exposureTime,
      shutter: formatShutter(exposureTime),
      iso: num(t.ISO) ?? num(t.ISOSpeedRatings) ?? num(t.PhotographicSensitivity),
      colorSpace: profile ?? colorSpace,
      iccProfile: profile,
      wideGamut: wide,
      captured: date instanceof Date ? date.toISOString() : str(date),
      software: str(t.Software),
      gps: lat !== undefined && lon !== undefined ? { lat, lon } : undefined,
      serials,
      fieldCount: Object.keys(t).length,
    };
  } catch {
    return empty;
  }
}

// ------------------------------------------------------------------ DNG --
/** Walk the TIFF IFD tree of a DNG and return its largest embedded JPEG preview. */
export function extractDngPreview(buf: ArrayBuffer): Blob | null {
  const v = new DataView(buf);
  if (v.byteLength < 16) return null;
  const order = v.getUint16(0);
  const le = order === 0x4949;
  if (!le && order !== 0x4d4d) return null;
  const u16 = (o: number) => v.getUint16(o, le);
  const u32 = (o: number) => v.getUint32(o, le);
  const typeSize: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 13: 4 };

  const candidates: { off: number; len: number; area: number }[] = [];
  const seen = new Set<number>();
  const queue: number[] = [u32(4)];

  const readVals = (entry: number): number[] => {
    const type = u16(entry + 2);
    const count = u32(entry + 4);
    const size = (typeSize[type] ?? 1) * count;
    const base = size <= 4 ? entry + 8 : u32(entry + 8);
    const out: number[] = [];
    for (let i = 0; i < Math.min(count, 4096); i++) {
      const o = base + i * (typeSize[type] ?? 1);
      if (o + 4 > v.byteLength) break;
      out.push(type === 3 ? u16(o) : type === 4 || type === 13 ? u32(o) : v.getUint8(o));
    }
    return out;
  };

  while (queue.length) {
    const ifd = queue.shift()!;
    if (!ifd || ifd + 2 > v.byteLength || seen.has(ifd)) continue;
    seen.add(ifd);
    const n = u16(ifd);
    const tags = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (e + 12 > v.byteLength) break;
      const tag = u16(e);
      if (tag === 0x014a || tag === 0x8769) {
        queue.push(...readVals(e)); // SubIFDs / Exif IFD
      } else {
        tags.set(tag, readVals(e));
      }
    }
    const next = ifd + 2 + n * 12;
    if (next + 4 <= v.byteLength) queue.push(u32(next));

    const w = tags.get(0x100)?.[0] ?? 0;
    const h = tags.get(0x101)?.[0] ?? 0;
    const jOff = tags.get(0x201)?.[0];
    const jLen = tags.get(0x202)?.[0];
    if (jOff && jLen) candidates.push({ off: jOff, len: jLen, area: w * h || jLen });
    const comp = tags.get(0x103)?.[0];
    const photometric = tags.get(0x106)?.[0];
    const offs = tags.get(0x111);
    const lens = tags.get(0x117);
    if ((comp === 7 || comp === 6) && photometric === 6 && offs?.length === 1 && lens?.length === 1) {
      candidates.push({ off: offs[0], len: lens[0], area: w * h || lens[0] });
    }
  }

  const valid = candidates
    .filter((c) => c.off + c.len <= v.byteLength && v.getUint8(c.off) === 0xff && v.getUint8(c.off + 1) === 0xd8)
    .sort((a, b) => b.area - a.area || b.len - a.len);
  if (!valid.length) return null;
  return new Blob([buf.slice(valid[0].off, valid[0].off + valid[0].len)], { type: "image/jpeg" });
}

// ---------------------------------------------------------------- decode --
async function bitmapFrom(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob, {
    imageOrientation: "from-image",
    colorSpaceConversion: "default",
    premultiplyAlpha: "none",
  });
}

function rasterize(src: CanvasImageSource, w: number, h: number, maxEdge: number): HTMLCanvasElement {
  const s = Math.min(1, maxEdge / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * s));
  const ch = Math.max(1, Math.round(h * s));
  const c = document.createElement("canvas");
  c.width = cw;
  c.height = ch;
  const ctx = c.getContext("2d", { colorSpace: "srgb", willReadFrequently: false } as CanvasRenderingContext2DSettings)!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, cw, ch);
  return c;
}

function thumbnail(src: CanvasImageSource, w: number, h: number, edge = 320): string {
  const c = rasterize(src, w, h, edge);
  return c.toDataURL("image/jpeg", 0.82);
}

export async function decodeImage(file: File): Promise<DecodedMedia> {
  const isHeic = /\.(heic|heif)$/i.test(file.name) || /heic|heif/i.test(file.type);
  const isDng = /\.dng$/i.test(file.name) || file.type === "image/x-adobe-dng";
  const telemetry = await readTelemetry(file);
  let bitmap: ImageBitmap | null = null;
  let decoder = "Native";

  if (isDng) {
    const preview = extractDngPreview(await file.arrayBuffer());
    if (!preview) throw new DecodeError("This DNG has no embedded preview to decode");
    bitmap = await bitmapFrom(preview);
    decoder = "ProRAW · embedded preview";
  } else {
    try {
      bitmap = await bitmapFrom(file);
      decoder = isHeic ? "HEIC · native" : "Native";
    } catch {
      if (!isHeic) throw new DecodeError("Unsupported or corrupt image");
    }
    if (!bitmap && isHeic) {
      const heic2any = (await import("heic2any")).default;
      const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.98 });
      bitmap = await bitmapFrom(Array.isArray(out) ? out[0] : out);
      decoder = "HEIC · libheif WASM";
    }
  }
  if (!bitmap) throw new DecodeError("Could not decode image");
  const canvas = rasterize(bitmap, bitmap.width, bitmap.height, maxWorkingEdge());
  const thumb = thumbnail(bitmap, bitmap.width, bitmap.height);
  bitmap.close();
  return { kind: "image", width: canvas.width, height: canvas.height, source: canvas, thumb, telemetry, decoder };
}

export async function decodeVideo(file: File): Promise<DecodedMedia> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = url;
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.crossOrigin = "anonymous";
  video.preload = "auto";
  await new Promise<void>((res, rej) => {
    video.onloadeddata = () => res();
    video.onerror = () => rej(new DecodeError("This browser cannot preview that video codec"));
  });
  await new Promise<void>((res) => {
    video.onseeked = () => res();
    video.currentTime = Math.min(0.1, (video.duration || 1) / 2);
  });
  const thumb = thumbnail(video, video.videoWidth, video.videoHeight);
  return {
    kind: "video",
    width: video.videoWidth,
    height: video.videoHeight,
    source: video,
    thumb,
    telemetry: { wideGamut: false, serials: [], fieldCount: 0 },
    decoder: "HTML5 video · ffmpeg.wasm export",
    duration: video.duration,
  };
}

export async function decodeMedia(file: File): Promise<DecodedMedia> {
  const kind = classify(file);
  if (kind === "image") return decodeImage(file);
  if (kind === "video") return decodeVideo(file);
  throw new DecodeError(`Unsupported file type: ${file.name}`);
}
