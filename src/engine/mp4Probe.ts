/**
 * MP4 / MOV container probe: reads the `moov` box only, straight from the file
 * on disk, so a multi-GB clip costs a few KB. No DOM, no ffmpeg.
 */
export interface VideoMeta {
  /** Sample-entry fourcc: hvc1, hev1, avc1, dvh1… */
  codec: string;
  /** Display size (rotation applied). */
  width: number;
  height: number;
  /** Clockwise display rotation stored in the track matrix. */
  rotation: 0 | 90 | 180 | 270;
  fps?: number;
  bitDepth: number;
  transfer: "hlg" | "pq" | "sdr";
  primaries?: "bt2020" | "p3" | "bt709";
  dolbyVision: boolean;
  durationSec?: number;
}

interface Box {
  type: string;
  /** Absolute payload range inside the DataView. */
  start: number;
  end: number;
}

/** No real moov comes close; guards against a corrupt size field. */
const MAX_MOOV = 256 * 1024 * 1024;

const fourcc = (v: DataView, o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

function* boxes(v: DataView, start: number, end: number): Generator<Box> {
  let p = start;
  while (p + 8 <= end) {
    let size = v.getUint32(p);
    let head = 8;
    if (size === 1 && p + 16 <= end) {
      size = v.getUint32(p + 8) * 2 ** 32 + v.getUint32(p + 12);
      head = 16;
    } else if (size === 0) size = end - p;
    if (size < head || p + size > end) return; // also ends at QuickTime's 4-byte zero terminator
    yield { type: fourcc(v, p + 4), start: p + head, end: p + size };
    p += size;
  }
}

const child = (v: DataView, b: Box | undefined, ...path: string[]): Box | undefined => {
  for (const t of path) {
    if (!b) return undefined;
    let hit: Box | undefined;
    for (const c of boxes(v, b.start, b.end)) if (c.type === t) { hit = c; break; }
    b = hit;
  }
  return b;
};

/** Walk the top-level boxes (moov may sit after gigabytes of mdat). */
async function readMoov(file: Blob): Promise<DataView | null> {
  let p = 0;
  while (p + 8 <= file.size) {
    const v = new DataView(await file.slice(p, p + 16).arrayBuffer());
    let size = v.getUint32(0);
    let head = 8;
    if (size === 1 && v.byteLength >= 16) {
      size = v.getUint32(8) * 2 ** 32 + v.getUint32(12);
      head = 16;
    } else if (size === 0) size = file.size - p;
    if (size < head) return null;
    if (fourcc(v, 4) === "moov") return size > MAX_MOOV ? null : new DataView(await file.slice(p + head, p + size).arrayBuffer());
    p += size;
  }
  return null;
}

/** Reads the moov box only (works on multi-GB files). Null = not MP4/MOV or unreadable. */
export async function probeMp4(file: Blob): Promise<VideoMeta | null> {
  try {
    const v = await readMoov(file);
    if (!v) return null;
    for (const trak of boxes(v, 0, v.byteLength)) {
      if (trak.type !== "trak") continue;
      const mdia = child(v, trak, "mdia");
      const hdlr = child(v, mdia, "hdlr");
      if (hdlr && fourcc(v, hdlr.start + 8) === "vide") {
        const meta = readVideoTrack(v, trak, mdia!);
        if (meta) return meta;
      }
    }
    return null;
  } catch {
    return null; // truncated / malformed
  }
}

function readVideoTrack(v: DataView, trak: Box, mdia: Box): VideoMeta | null {
  const stbl = child(v, mdia, "minf", "stbl");
  const stsd = child(v, stbl, "stsd");
  if (!stsd) return null;
  const [entry] = boxes(v, stsd.start + 8, stsd.end);
  if (!entry) return null;

  const coded = { w: v.getUint16(entry.start + 24), h: v.getUint16(entry.start + 26) };
  const rotation = trackRotation(v, child(v, trak, "tkhd"));
  const swap = rotation === 90 || rotation === 270;

  let bitDepth = /^(ap[cn4x]|apc)/.test(entry.type) ? 10 : 8; // ProRes carries no config box
  let transfer: VideoMeta["transfer"] | undefined;
  let primaries: VideoMeta["primaries"];
  let dv: number | null = null; // base-layer compatibility id
  for (const b of boxes(v, entry.start + 78, entry.end)) {
    if (b.type === "hvcC") bitDepth = 8 + (v.getUint8(b.start + 17) & 7);
    else if (b.type === "avcC") bitDepth = avcBitDepth(v, b);
    else if (b.type === "av1C") bitDepth = v.getUint8(b.start + 2) & 0x40 ? (v.getUint8(b.start + 2) & 0x20 ? 12 : 10) : 8;
    else if (b.type === "vpcC") bitDepth = v.getUint8(b.start + 6) >> 4;
    else if (b.type === "dvcC" || b.type === "dvvC" || b.type === "dvwC") dv = v.getUint8(b.start + 4) >> 4;
    else if (b.type === "colr" && /^ncl[xc]$/.test(fourcc(v, b.start))) {
      const p = v.getUint16(b.start + 4);
      const t = v.getUint16(b.start + 6);
      primaries = p === 9 ? "bt2020" : p === 11 || p === 12 ? "p3" : p === 1 ? "bt709" : undefined;
      transfer = t === 18 ? "hlg" : t === 16 ? "pq" : "sdr";
    }
  }
  // Dolby Vision without a colr box: the compatibility id names the base layer (4 = HLG).
  if (!transfer) transfer = dv === null || dv === 2 ? "sdr" : dv === 4 ? "hlg" : "pq";

  const { fps, durationSec } = readTiming(v, child(v, mdia, "mdhd"), child(v, stbl, "stts"));
  return {
    codec: entry.type,
    width: swap ? coded.h : coded.w,
    height: swap ? coded.w : coded.h,
    rotation,
    fps,
    bitDepth,
    transfer,
    primaries,
    dolbyVision: dv !== null || /^(dvh1|dvhe|dva1|dvav)$/.test(entry.type),
    durationSec,
  };
}

function trackRotation(v: DataView, tkhd: Box | undefined): VideoMeta["rotation"] {
  if (!tkhd) return 0;
  const m = tkhd.start + (v.getUint8(tkhd.start) === 1 ? 52 : 40); // matrix {a b u c d v x y w}
  const deg = Math.round((Math.atan2(v.getInt32(m + 4), v.getInt32(m)) * 180) / Math.PI / 90) * 90;
  return ((deg + 360) % 360) as VideoMeta["rotation"];
}

function readTiming(v: DataView, mdhd: Box | undefined, stts: Box | undefined): { fps?: number; durationSec?: number } {
  if (!mdhd) return {};
  const v1 = v.getUint8(mdhd.start) === 1;
  const scale = v.getUint32(mdhd.start + (v1 ? 20 : 12));
  const duration = v1 ? v.getUint32(mdhd.start + 24) * 2 ** 32 + v.getUint32(mdhd.start + 28) : v.getUint32(mdhd.start + 16);
  if (!scale) return {};
  const durationSec = duration > 0 ? duration / scale : undefined;
  if (!stts) return { durationSec };
  const deltas = new Map<number, number>();
  let frames = 0;
  let ticks = 0;
  for (let i = 0, n = v.getUint32(stts.start + 4), p = stts.start + 8; i < n && p + 8 <= stts.end; i++, p += 8) {
    const count = v.getUint32(p);
    const delta = v.getUint32(p + 4);
    deltas.set(delta, (deltas.get(delta) ?? 0) + count);
    frames += count;
    ticks += count * delta;
  }
  if (!frames || !ticks) return { durationSec }; // fragmented MP4: no table
  // Dominant frame duration = the shooting cadence (phones drop the odd frame);
  // evenly mixed deltas (16/17 ms) are timescale rounding, so average those.
  const [delta, count] = [...deltas].sort((a, b) => b[1] - a[1])[0];
  const fps = delta && count >= frames * 0.85 ? scale / delta : (frames * scale) / ticks;
  return { fps: Math.round(fps * 1000) / 1000, durationSec };
}

/** High-profile avcC carries the bit depth after the parameter sets. */
function avcBitDepth(v: DataView, b: Box): number {
  if (![100, 110, 122, 144, 244].includes(v.getUint8(b.start + 1))) return 8;
  let p = b.start + 5;
  for (let set = 0; set < 2; set++) {
    const n = v.getUint8(p++) & (set === 0 ? 0x1f : 0xff);
    for (let i = 0; i < n; i++) p += 2 + v.getUint16(p);
  }
  return p + 2 <= b.end ? 8 + (v.getUint8(p + 1) & 7) : 8;
}
