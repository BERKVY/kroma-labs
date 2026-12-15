/**
 * [BETA] HDR gain maps: read the one an iPhone (HEIC / JPEG) or Ultra HDR
 * camera stored next to the photo, carry it through our framing, and attach it
 * to the exported JPEG so HDR screens light the highlights up again.
 *
 * The exported file is an ordinary SDR JPEG with a second, gray JPEG behind it:
 *   primary   EXIF · XMP (hdrgm + GContainer) · ISO 21496-1 version · MPF index
 *   gain map  XMP hdrgm parameters · ISO 21496-1 parameters
 * which is what Android 14+, iOS 18+, Chrome and Instagram look for.
 *
 * Internally a map holds log2 gain per pixel, whatever the source encoding was.
 */
import { srgbDecode } from "./colorScience";
import type { Composition } from "./canvasFill";
import { encodeGray } from "./compressorClient";

export interface GainMap {
  width: number;
  height: number;
  /** log2(HDR / SDR) per pixel; 0 = no boost. */
  log2: Float32Array;
  /** Display headroom (stops over SDR white) at which the full boost applies. */
  headroom: number;
  /** Added to both renditions before the ratio (hdrgm OffsetSDR / OffsetHDR). */
  offsets: { sdr: number; hdr: number };
  origin: "apple" | "ultrahdr";
}

const APPLE_AUX = "urn:com:apple:photo:2020:aux:hdrgainmap";
const HDRGM_NS = "http://ns.adobe.com/hdr-gain-map/1.0/";
const XMP_ID = "http://ns.adobe.com/xap/1.0/\0";
const ISO_ID = "urn:iso:std:iso:ts:21496:-1\0";

const latin1 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8;
const isHeif = (b: Uint8Array) => /^ftyp(hei|hev|mif|msf|avif)/.test(latin1(b.subarray(4, 12)));

// ---------------------------------------------------------------- detect --
/** Reads the headers only. Never throws. */
export async function hasGainMap(file: Blob): Promise<boolean> {
  try {
    const head = new Uint8Array(await file.slice(0, 512 * 1024).arrayBuffer());
    if (isHeif(head)) {
      const meta = [...boxes(viewOf(head), 0, head.length, true)].find((b) => b.type === "meta");
      return !!meta && latin1(head.subarray(meta.start, meta.end)).includes(APPLE_AUX);
    }
    if (!isJpeg(head)) return false;
    const segs = jpegSegments(head);
    if (segs.some((s) => s.xmp?.includes(HDRGM_NS) && /GainMap/.test(s.xmp))) return true;
    for (const e of mpfImages(head, segs)) {
      const part = new Uint8Array(await file.slice(e.start, Math.min(e.end, e.start + 64 * 1024)).arrayBuffer());
      if (isJpeg(part) && describeSecondary(part)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Decode the gain map, upright like the decoded photo. Null = none, or not one we can use. */
export async function extractGainMap(file: Blob): Promise<GainMap | null> {
  try {
    const b = new Uint8Array(await file.arrayBuffer());
    return isJpeg(b) ? await fromJpeg(b) : isHeif(b) ? await fromHeic(b) : null;
  } catch (err) {
    console.info("[KROMA] gain map skipped:", err instanceof Error ? err.message : err);
    return null;
  }
}

// ------------------------------------------------------------------ JPEG --
interface Segment {
  marker: number;
  /** Payload range (after the length field). */
  start: number;
  end: number;
  xmp?: string;
}

/** Marker segments up to the first scan. */
function jpegSegments(b: Uint8Array): Segment[] {
  const out: Segment[] = [];
  let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const marker = b[p + 1];
    if (marker === 0xff) {
      p++; // fill byte
      continue;
    }
    const len = (b[p + 2] << 8) | b[p + 3];
    const end = p + 2 + len;
    if (marker === 0xda || len < 2 || end > b.length) break;
    const seg: Segment = { marker, start: p + 4, end };
    if (marker === 0xe1 && latin1(b.subarray(p + 4, p + 4 + XMP_ID.length)) === XMP_ID) seg.xmp = latin1(b.subarray(p + 4 + XMP_ID.length, end));
    out.push(seg);
    p = end;
  }
  return out;
}

const startsWith = (b: Uint8Array, s: Segment, id: string) => latin1(b.subarray(s.start, Math.min(s.end, s.start + id.length))) === id;

/** Secondary images listed in the MPF index (CIPA DC-007), as absolute byte ranges. */
function mpfImages(b: Uint8Array, segs: Segment[]): { start: number; end: number }[] {
  const seg = segs.find((s) => s.marker === 0xe2 && startsWith(b, s, "MPF\0"));
  if (!seg) return [];
  const base = seg.start + 4; // offsets count from the TIFF header
  const v = viewOf(b);
  const le = v.getUint16(base) === 0x4949;
  const ifd = base + v.getUint32(base + 4, le);
  for (let i = 0, n = v.getUint16(ifd, le); i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (v.getUint16(e, le) !== 0xb002) continue;
    const at = base + v.getUint32(e + 8, le);
    const out = [];
    for (let k = 1; k < v.getUint32(e + 4, le) / 16; k++) {
      const start = base + v.getUint32(at + k * 16 + 8, le);
      out.push({ start, end: start + v.getUint32(at + k * 16 + 4, le) });
    }
    return out;
  }
  return [];
}

interface GainParams {
  kind: "apple" | "ultrahdr";
  /** Apple: headroom when the XMP states it. Linear, as libavif reads it (as stops it would exceed Apple's 8× ceiling). */
  appleHeadroom?: number;
  min: number[];
  max: number[];
  gamma: number[];
  capacity: number;
  offsets: { sdr: number; hdr: number };
}

/** What a secondary JPEG says about itself; null if it isn't an SDR-base gain map. */
export function describeSecondary(b: Uint8Array): GainParams | null {
  const segs = jpegSegments(b);
  const xmp = segs.map((s) => s.xmp ?? "").join("");
  const blank = { min: [0], max: [1], gamma: [1], capacity: 1, offsets: { sdr: 0, hdr: 0 } };
  if (xmp.includes(APPLE_AUX)) return { ...blank, kind: "apple", appleHeadroom: xmpNumbers(xmp, "HDRGainMapHeadroom")?.[0] };
  const iso = segs.find((s) => s.marker === 0xe2 && s.end - s.start > ISO_ID.length + 4 && startsWith(b, s, ISO_ID));
  if (iso) {
    const p = readIso(b.subarray(iso.start + ISO_ID.length, iso.end));
    if (p) return p;
  }
  if (!xmp.includes(HDRGM_NS) || /BaseRenditionIsHDR\s*(=\s*"|>)\s*true/i.test(xmp)) return null;
  const max = xmpNumbers(xmp, "GainMapMax");
  if (!max) return null;
  return {
    kind: "ultrahdr",
    min: xmpNumbers(xmp, "GainMapMin") ?? [0],
    max,
    gamma: xmpNumbers(xmp, "Gamma") ?? [1],
    capacity: xmpNumbers(xmp, "HDRCapacityMax")?.[0] ?? Math.max(...max),
    offsets: { sdr: xmpNumbers(xmp, "OffsetSDR")?.[0] ?? 1 / 64, hdr: xmpNumbers(xmp, "OffsetHDR")?.[0] ?? 1 / 64 },
  };
}

/** `ns:Name="1.2"`, `<ns:Name>1.2</…>` or an rdf:Seq of three. */
function xmpNumbers(xmp: string, name: string): number[] | undefined {
  const attr = xmp.match(new RegExp(`:${name}\\s*=\\s*["']([^"']+)["']`));
  const body = attr ? attr[1] : xmp.match(new RegExp(`<\\w+:${name}[^>]*>([\\s\\S]*?)</\\w+:${name}>`))?.[1];
  const nums = body?.replace(/<[^>]*>/g, " ").trim().split(/[\s,]+/).map(Number);
  return nums?.length && nums.every(Number.isFinite) ? nums : undefined;
}

/** ISO 21496-1 gain map metadata, version 0. */
function readIso(b: Uint8Array): GainParams | null {
  const v = viewOf(b);
  if (v.getUint16(0) !== 0) return null;
  const flags = v.getUint8(4);
  let p = 5;
  const common = flags & 8 ? v.getUint32((p += 4) - 4) : 0;
  const num = (signed: boolean) => {
    const n = signed ? v.getInt32(p) : v.getUint32(p);
    const d = common || v.getUint32(p + 4);
    p += common ? 4 : 8;
    return n / d;
  };
  const base = num(false);
  const alternate = num(false);
  if (base !== 0 || flags & 4 || !(alternate > 0)) return null; // HDR base: not our case
  const min = [], max = [], gamma = [], sdr = [], hdr = [];
  for (let c = 0; c < (flags & 0x80 ? 3 : 1); c++) {
    min.push(num(true));
    max.push(num(true));
    gamma.push(num(false));
    sdr.push(num(true));
    hdr.push(num(true));
  }
  if (![...min, ...max, ...gamma, sdr[0], hdr[0]].every(Number.isFinite)) return null;
  return { kind: "ultrahdr", min, max, gamma, capacity: alternate, offsets: { sdr: sdr[0], hdr: hdr[0] } };
}

async function fromJpeg(b: Uint8Array): Promise<GainMap | null> {
  const segs = jpegSegments(b);
  const exif = segs.find((s) => s.marker === 0xe1 && startsWith(b, s, "Exif\0\0"));
  const facts = exif ? readExifFacts(b.subarray(exif.start + 6, exif.end)) : {};
  const ranges = mpfImages(b, segs);
  // Containers without an MPF index: the GContainer directory gives the trailing length.
  const length = Number(segs.map((s) => s.xmp ?? "").join("").match(/Semantic\s*=\s*"GainMap"[\s\S]*?Length\s*=\s*"(\d+)"/)?.[1]);
  if (!ranges.length && length) ranges.push({ start: b.length - length, end: b.length });
  for (const r of ranges) {
    const part = b.subarray(r.start, r.end);
    const params = isJpeg(part) ? describeSecondary(part) : null;
    if (!params) continue;
    const img = await pixels(new Blob([part.slice()], { type: "image/jpeg" }));
    const map = toGainMap(img, params, facts);
    return map && orient(map, facts.orientation ?? 1);
  }
  return null;
}

interface ExifFacts {
  orientation?: number;
  maker33?: number;
  maker48?: number;
}

/** Orientation + Apple's MakerNote 0x21 (HDRHeadroom) / 0x30 (HDRGain). */
export function readExifFacts(tiff: Uint8Array): ExifFacts {
  const out: ExifFacts = {};
  const v = viewOf(tiff);
  const ifd = (at: number, base: number, le: boolean, visit: (tag: number, entry: number) => void) => {
    if (at + 2 > v.byteLength) return;
    for (let i = 0, n = v.getUint16(at, le); i < n && at + 14 + i * 12 <= v.byteLength; i++) visit(v.getUint16(at + 2 + i * 12, le), at + 2 + i * 12);
  };
  try {
    const le = v.getUint16(0) === 0x4949;
    ifd(v.getUint32(4, le), 0, le, (tag, e) => {
      if (tag === 0x0112) out.orientation = v.getUint16(e + 8, le);
      if (tag !== 0x8769) return;
      ifd(v.getUint32(e + 8, le), 0, le, (t, x) => {
        if (t !== 0x927c) return;
        const note = v.getUint32(x + 8, le); // "Apple iOS\0" + version + byte order, offsets from here
        if (latin1(tiff.subarray(note, note + 9)) !== "Apple iOS") return;
        const mle = v.getUint16(note + 12) === 0x4949;
        ifd(note + 14, note, mle, (m, y) => {
          if ((m !== 0x21 && m !== 0x30) || v.getUint16(y + 2, mle) !== 10) return;
          const at = note + v.getUint32(y + 8, mle);
          out[m === 0x21 ? "maker33" : "maker48"] = v.getInt32(at, mle) / v.getInt32(at + 4, mle);
        });
      });
    });
  } catch {
    /* truncated maker note: keep what was read */
  }
  return out;
}

/** Apple, "Applying Apple HDR effect to your photos". Returns the linear headroom. */
export function appleHeadroom(f: Pick<ExifFacts, "maker33" | "maker48">): number | undefined {
  const { maker33: a, maker48: b } = f;
  if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) return undefined;
  const stops = a < 1 ? (b <= 0.01 ? -20 * b + 1.8 : -0.101 * b + 1.601) : b <= 0.01 ? -70 * b + 3 : -0.303 * b + 2.303;
  return 2 ** Math.max(stops, 0);
}

function toGainMap(img: ImageData, p: GainParams, facts: ExifFacts): GainMap | null {
  const n = img.width * img.height;
  const log2 = new Float32Array(n);
  if (p.kind === "apple") {
    const h = p.appleHeadroom ?? appleHeadroom(facts);
    if (!h || h <= 1.001) return null;
    const lut = Float32Array.from({ length: 256 }, (_, v) => Math.log2(1 + (h - 1) * srgbDecode(v / 255)));
    for (let i = 0; i < n; i++) log2[i] = lut[img.data[i * 4]];
    return { width: img.width, height: img.height, log2, headroom: Math.log2(h), offsets: p.offsets, origin: "apple" };
  }
  // Per-channel maps collapse to luma-weighted log gain (we export one channel).
  const at = (a: number[], c: number) => a[c] ?? a[0];
  const w = [0.2126, 0.7152, 0.0722];
  const luts = w.map((k, c) =>
    Float32Array.from({ length: 256 }, (_, v) => k * (at(p.min, c) + (at(p.max, c) - at(p.min, c)) * (v / 255) ** (1 / (at(p.gamma, c) || 1)))),
  );
  for (let i = 0; i < n; i++) log2[i] = luts[0][img.data[i * 4]] + luts[1][img.data[i * 4 + 1]] + luts[2][img.data[i * 4 + 2]];
  return { width: img.width, height: img.height, log2, headroom: p.capacity, offsets: p.offsets, origin: "ultrahdr" };
}

/** The gain-map JPEG has no orientation of its own: follow the primary's EXIF tag. */
function orient(m: GainMap, o: number): GainMap {
  if (o < 2 || o > 8) return m;
  const turn = o >= 5;
  const { width: w, height: h } = m;
  const W = turn ? h : w, H = turn ? w : h;
  const out = new Float32Array(m.log2.length);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [sx, sy] = [
        [x, y], [w - 1 - x, y], [w - 1 - x, h - 1 - y], [x, h - 1 - y], // 1‥4
        [y, x], [y, h - 1 - x], [w - 1 - y, h - 1 - x], [w - 1 - y, x], // 5‥8
      ][o - 1];
      out[y * W + x] = m.log2[sy * w + sx];
    }
  return { ...m, width: W, height: H, log2: out };
}

async function pixels(blob: Blob): Promise<ImageData> {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", imageOrientation: "from-image" });
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, c.width, c.height);
}

// ------------------------------------------------------------------ HEIC --
interface Box {
  type: string;
  head: number;
  start: number;
  end: number;
}

function* boxes(v: DataView, from: number, to: number, partial = false): Generator<Box> {
  let p = from;
  while (p + 8 <= to) {
    let size = v.getUint32(p);
    let head = 8;
    if (size === 1 && p + 16 <= to) {
      size = v.getUint32(p + 8) * 2 ** 32 + v.getUint32(p + 12);
      head = 16;
    } else if (size === 0) size = to - p;
    if (size < head || (p + size > to && !partial)) return;
    yield { type: String.fromCharCode(v.getUint8(p + 4), v.getUint8(p + 5), v.getUint8(p + 6), v.getUint8(p + 7)), head: p, start: p + head, end: Math.min(to, p + size) };
    p += size;
  }
}

/**
 * Decoders only hand out the primary item, so present the auxiliary one as
 * primary: an in-memory copy with `pitm` re-pointed, its `auxl` reference
 * disarmed, and the "hidden" flags swapped (libheif refuses a hidden primary,
 * and heic2any returns the first visible image).
 */
export function heicWithAuxAsPrimary(file: Uint8Array, urn = APPLE_AUX): { file: Uint8Array<ArrayBuffer>; exif?: Uint8Array; xmp: string } | null {
  const b = file.slice() as Uint8Array<ArrayBuffer>;
  const v = viewOf(b);
  const meta = [...boxes(v, 0, b.length)].find((x) => x.type === "meta");
  if (!meta) return null;
  const top = [...boxes(v, meta.start + 4, meta.end)];
  const find = (list: Box[], t: string) => list.find((x) => x.type === t);
  const pitm = find(top, "pitm"), iprp = find(top, "iprp"), iref = find(top, "iref");
  if (!pitm || !iprp) return null;
  const props = [...boxes(v, iprp.start, iprp.end)];
  const ipco = find(props, "ipco"), ipma = find(props, "ipma");
  if (!ipco || !ipma) return null;
  const aux = [...boxes(v, ipco.start, ipco.end)].findIndex((x) => x.type === "auxC" && latin1(b.subarray(x.start + 4, x.end)).startsWith(urn)) + 1;
  if (!aux) return null;

  // Which item carries that property?
  const wideId = v.getUint8(ipma.start) >= 1, wideIdx = v.getUint8(ipma.start + 3) & 1;
  let id = 0;
  for (let p = ipma.start + 8, n = v.getUint32(ipma.start + 4); n > 0 && !id; n--) {
    const item = wideId ? v.getUint32(p) : v.getUint16(p);
    p += wideId ? 4 : 2;
    for (let k = v.getUint8(p++); k > 0; k--) {
      const idx = wideIdx ? v.getUint16(p) & 0x7fff : v.getUint8(p) & 0x7f;
      p += wideIdx ? 2 : 1;
      if (idx === aux) id = item;
    }
  }
  if (!id) return null;

  if (v.getUint8(pitm.start) === 0) v.setUint16(pitm.start + 4, id);
  else v.setUint32(pitm.start + 4, id);
  if (iref) {
    const wide = v.getUint8(iref.start) >= 1;
    for (const r of boxes(v, iref.start + 4, iref.end)) if (r.type === "auxl" && (wide ? v.getUint32(r.start) : v.getUint16(r.start)) === id) b.set(ascii("free"), r.head + 4);
  }
  const iinf = find(top, "iinf");
  if (iinf)
    for (const e of infeBoxes(v, iinf)) {
      const flags = v.getUint8(e.start + 3);
      v.setUint8(e.start + 3, infeId(v, e) === id ? flags & 0xfe : flags | 1);
    }

  // Headroom lives in the Exif maker note or in the map's own XMP item.
  const items = heicItems(b, v, top);
  const raw = items.find((i) => i.type === "Exif")?.data;
  return {
    file: b,
    exif: raw && raw.length > 10 ? raw.subarray(4 + viewOf(raw).getUint32(0)) : undefined,
    xmp: items.filter((i) => i.type === "mime").map((i) => latin1(i.data)).join("\n"),
  };
}

const infeBoxes = (v: DataView, iinf: Box) => boxes(v, iinf.start + (v.getUint8(iinf.start) === 0 ? 6 : 8), iinf.end);
const infeId = (v: DataView, e: Box) => (v.getUint8(e.start) === 3 ? v.getUint32(e.start + 4) : v.getUint16(e.start + 4));

/** Metadata items (Exif, XMP) stored in the file or in `idat`. */
function heicItems(b: Uint8Array, v: DataView, top: Box[]): { type: string; data: Uint8Array }[] {
  const iinf = top.find((x) => x.type === "iinf"), iloc = top.find((x) => x.type === "iloc"), idat = top.find((x) => x.type === "idat");
  if (!iinf || !iloc) return [];
  const types = new Map<number, string>();
  for (const e of infeBoxes(v, iinf)) {
    const t = e.start + (v.getUint8(e.start) === 3 ? 10 : 8);
    types.set(infeId(v, e), latin1(b.subarray(t, t + 4)));
  }
  const ver = v.getUint8(iloc.start);
  const [a, c] = [v.getUint8(iloc.start + 4), v.getUint8(iloc.start + 5)];
  const sizes = { off: a >> 4, len: a & 15, base: c >> 4, idx: ver ? c & 15 : 0 };
  let p = iloc.start + 6;
  const num = (n: number) => {
    let r = 0;
    for (let i = 0; i < n; i++) r = r * 256 + v.getUint8(p++);
    return r;
  };
  const out: { type: string; data: Uint8Array }[] = [];
  for (let n = num(ver < 2 ? 2 : 4); n > 0; n--) {
    const id = num(ver < 2 ? 2 : 4);
    const method = ver ? num(2) & 15 : 0;
    num(2); // data reference
    const base = num(sizes.base);
    const parts: Uint8Array[] = [];
    for (let k = num(2); k > 0; k--) {
      num(sizes.idx);
      const off = num(sizes.off) + base + (method === 1 ? (idat?.start ?? 0) : 0);
      const len = num(sizes.len);
      parts.push(b.subarray(off, off + len));
    }
    const type = types.get(id) ?? "";
    if (type === "Exif" || type === "mime") out.push({ type, data: concat(parts) });
  }
  return out;
}

async function fromHeic(b: Uint8Array): Promise<GainMap | null> {
  const r = heicWithAuxAsPrimary(b);
  if (!r) return null;
  const blob = new Blob([r.file], { type: "image/heic" });
  let img: ImageData;
  try {
    img = await pixels(blob); // Safari
  } catch {
    const heic2any = (await import("heic2any")).default;
    const out = await heic2any({ blob, toType: "image/png" });
    img = await pixels(Array.isArray(out) ? out[0] : out);
  }
  // `irot` is already applied by the decoder, so the EXIF orientation is not.
  const facts = r.exif ? readExifFacts(r.exif) : {};
  return toGainMap(img, { kind: "apple", appleHeadroom: xmpNumbers(r.xmp, "HDRGainMapHeadroom")?.[0], min: [0], max: [1], gamma: [1], capacity: 1, offsets: { sdr: 0, hdr: 0 } }, facts);
}

// -------------------------------------------------------------- geometry --
/**
 * Re-frame the map exactly like `composeForPlatform` framed the picture, at
 * half the delivery size. Backdrop and matte stay at zero boost.
 * `straighten` + the graded aspect repeat the engine's crop-to-fill rotation.
 */
export function composeGainMap(map: GainMap, comp: Pick<Composition, "image" | "foreground">, o: { straighten?: number } = {}): GainMap {
  const W = Math.max(1, Math.round(comp.image.width / 2)), H = Math.max(1, Math.round(comp.image.height / 2));
  const { rect, crop } = comp.foreground;
  const log2 = new Float32Array(W * H);
  const aspect = map.width / map.height;
  const rad = ((o.straighten ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const zoom = Math.abs(cos) + Math.max(aspect, 1 / aspect) * Math.abs(sin);
  const sample = (u: number, v: number) => {
    if (rad) {
      // Same mapping as GradingEngine.viewToSource().
      const qx = (u - 0.5) * aspect, qy = 0.5 - v;
      u = (qx * cos - qy * sin) / zoom / aspect + 0.5;
      v = 0.5 - (qx * sin + qy * cos) / zoom;
    }
    const x = Math.min(map.width - 1, Math.max(0, u * map.width - 0.5)), y = Math.min(map.height - 1, Math.max(0, v * map.height - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, map.width - 1), y1 = Math.min(y0 + 1, map.height - 1);
    const fx = x - x0, fy = y - y0, d = map.log2, w = map.width;
    return (d[y0 * w + x0] * (1 - fx) + d[y0 * w + x1] * fx) * (1 - fy) + (d[y1 * w + x0] * (1 - fx) + d[y1 * w + x1] * fx) * fy;
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let sum = 0;
      for (const [dx, dy] of SUB) {
        const fx = (((x + dx) / W) * comp.image.width - rect.x) / rect.w, fy = (((y + dy) / H) * comp.image.height - rect.y) / rect.h;
        if (fx >= 0 && fx < 1 && fy >= 0 && fy < 1) sum += sample(crop.x + fx * crop.w, crop.y + fy * crop.h);
      }
      log2[y * W + x] = sum / SUB.length;
    }
  return { ...map, width: W, height: H, log2 };
}
/** 2×2 supersampling: maps are usually larger than half the delivery size. */
const SUB = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const;

// ----------------------------------------------------------------- write --
/** A finished secondary image, ready for {@link embedGainMap}. */
export interface EncodedGainMap {
  jpeg: Uint8Array;
  min: number;
  max: number;
}

/** Quantise to 8 bits and JPEG-encode. Null when there is nothing to boost. */
export async function encodeGainMap(map: GainMap): Promise<EncodedGainMap | null> {
  let min = 0, max = 0;
  for (const v of map.log2) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max < 0.05) return null;
  const px = new Uint8ClampedArray(map.log2.length);
  for (let i = 0; i < px.length; i++) px[i] = Math.round(((map.log2[i] - min) / (max - min)) * 255);
  const gray = new Uint8Array(await encodeGray(px, map.width, map.height, 90));
  return { jpeg: secondaryJpeg(gray, min, max, map.headroom, map.offsets), min, max };
}

/** Parameters in both dialects (XMP for Android/Chrome/Adobe, ISO for iOS 18+). */
export function secondaryJpeg(gray: Uint8Array, min: number, max: number, headroom: number, offsets: GainMap["offsets"]): Uint8Array {
  const f = (v: number) => String(+v.toFixed(6));
  const xmp = xmpPacket(
    `xmlns:hdrgm="${HDRGM_NS}" hdrgm:Version="1.0" hdrgm:GainMapMin="${f(min)}" hdrgm:GainMapMax="${f(max)}" hdrgm:Gamma="1" hdrgm:OffsetSDR="${f(offsets.sdr)}" hdrgm:OffsetHDR="${f(offsets.hdr)}" hdrgm:HDRCapacityMin="0" hdrgm:HDRCapacityMax="${f(headroom)}" hdrgm:BaseRenditionIsHDR="False"`,
  );
  const iso = new Uint8Array(61);
  const v = viewOf(iso); // min/writer version 0
  iso[4] = 0x40; // single channel, gain applies in the base image's primaries
  [0, headroom, min, max, 1, offsets.sdr, offsets.hdr].forEach((x, i) => {
    v.setInt32(5 + i * 8, Math.round(x * 1e6));
    v.setUint32(9 + i * 8, 1e6);
  });
  return concat([gray.subarray(0, 2), app(0xe1, XMP_ID, xmp), app(0xe2, ISO_ID, iso), gray.subarray(2)]);
}

function app(marker: number, id: string, body: Uint8Array): Uint8Array {
  const len = 2 + id.length + body.length;
  return concat([new Uint8Array([0xff, marker, len >> 8, len & 255]), ascii(id), body]);
}

const xmpPacket = (attrs: string, body = "") =>
  ascii(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ${attrs}${body ? `>${body}</rdf:Description>` : "/>"}</rdf:RDF></x:xmpmeta>`);

/** GContainer directory + ISO version marker for the primary image. */
function primarySegments(mapBytes: number): Uint8Array {
  const item = (attrs: string) => `<rdf:li rdf:parseType="Resource"><Container:Item ${attrs}/></rdf:li>`;
  const xmp = xmpPacket(
    `xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/" xmlns:hdrgm="${HDRGM_NS}" hdrgm:Version="1.0"`,
    `<Container:Directory><rdf:Seq>${item('Item:Semantic="Primary" Item:Mime="image/jpeg"')}${item(`Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${mapBytes}"`)}</rdf:Seq></Container:Directory>`,
  );
  return concat([app(0xe1, XMP_ID, xmp), app(0xe2, ISO_ID, new Uint8Array(4))]);
}

const MPF_BYTES = 90;

/** Exact number of bytes {@link embedGainMap} adds: reserve it in the size budget. */
export const gainMapBytes = (m: EncodedGainMap): number => m.jpeg.length + primarySegments(m.jpeg.length).length + MPF_BYTES;

/** Attach the map. EXIF and every other segment of the primary are kept as they are. */
export function embedGainMap(primary: ArrayBuffer, map: EncodedGainMap): ArrayBuffer {
  const src = new Uint8Array(primary);
  if (!isJpeg(src)) return primary;
  // After JFIF / EXIF, where readers expect XMP.
  const lead = jpegSegments(src).filter((s) => s.marker === 0xe0 || (s.marker === 0xe1 && startsWith(src, s, "Exif\0\0")));
  const at = lead.length ? lead[lead.length - 1].end : 2;
  const meta = primarySegments(map.jpeg.length);
  const primaryLen = src.length + meta.length + MPF_BYTES;
  const tiff = at + meta.length + 8; // MPF offsets count from its own TIFF header

  const mpf = new Uint8Array(MPF_BYTES);
  mpf.set(ascii("\xff\xe2\x00\x58MPF\0MM\0*"));
  const v = viewOf(mpf);
  const T = 8;
  v.setUint32(T + 4, 8);
  v.setUint16(T + 8, 3);
  const entry = (i: number, tag: number, type: number, count: number, value: number) => {
    const e = T + 10 + i * 12;
    v.setUint16(e, tag);
    v.setUint16(e + 2, type);
    v.setUint32(e + 4, count);
    v.setUint32(e + 8, value);
  };
  entry(0, 0xb000, 7, 4, 0x30313030); // version "0100"
  entry(1, 0xb001, 4, 1, 2); // two images
  entry(2, 0xb002, 7, 32, 50); // index right after the IFD
  v.setUint32(T + 50, 0x030000); // baseline primary
  v.setUint32(T + 54, primaryLen);
  v.setUint32(T + 70, map.jpeg.length);
  v.setUint32(T + 74, primaryLen - tiff);

  return concat([src.subarray(0, at), meta, mpf, src.subarray(at), map.jpeg]).buffer as ArrayBuffer;
}
