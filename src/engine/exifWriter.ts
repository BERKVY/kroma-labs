/**
 * Minimal EXIF (TIFF) writer for exported JPEGs.
 *
 * The encoders emit metadata-free files, so we write back exactly what the
 * user chose to keep: camera + lens telemetry and an explicit sRGB ColorSpace
 * tag. With the Privacy Sanitizer on, GPS and every serial number are dropped.
 */
import type { Telemetry } from "./decoder";

type Entry = { tag: number; type: number; count: number; data: Uint8Array };

const ASCII = 2, SHORT = 3, LONG = 4, RATIONAL = 5, BYTE = 1;

const enc = new TextEncoder();
const ascii = (tag: number, s: string): Entry => {
  const b = enc.encode(s.replace(/[^\x20-\x7e]/g, "").slice(0, 120) + "\0");
  return { tag, type: ASCII, count: b.length, data: b };
};
const short = (tag: number, v: number): Entry => {
  const d = new Uint8Array(2);
  new DataView(d.buffer).setUint16(0, Math.round(v) & 0xffff, true);
  return { tag, type: SHORT, count: 1, data: d };
};
const long = (tag: number, v: number): Entry => {
  const d = new Uint8Array(4);
  new DataView(d.buffer).setUint32(0, v >>> 0, true);
  return { tag, type: LONG, count: 1, data: d };
};
const rationals = (tag: number, vals: [number, number][]): Entry => {
  const d = new Uint8Array(vals.length * 8);
  const dv = new DataView(d.buffer);
  vals.forEach(([n, den], i) => {
    dv.setUint32(i * 8, Math.max(0, Math.round(n)) >>> 0, true);
    dv.setUint32(i * 8 + 4, Math.max(1, Math.round(den)) >>> 0, true);
  });
  return { tag, type: RATIONAL, count: vals.length, data: d };
};
const toRational = (v: number, den = 1000): [number, number] => [v * den, den];
const dms = (deg: number): [number, number][] => {
  const a = Math.abs(deg);
  const d = Math.floor(a);
  const m = Math.floor((a - d) * 60);
  const s = (a - d - m / 60) * 3600;
  return [[d, 1], [m, 1], [s * 1000, 1000]];
};

const pad = (n: number) => n + (n & 1);
const ifdSize = (entries: Entry[]) =>
  2 + entries.length * 12 + 4 + entries.reduce((s, e) => s + (e.data.length > 4 ? pad(e.data.length) : 0), 0);

function writeIfd(view: DataView, bytes: Uint8Array, offset: number, entries: Entry[]) {
  entries.sort((a, b) => a.tag - b.tag);
  view.setUint16(offset, entries.length, true);
  let dataOff = offset + 2 + entries.length * 12 + 4;
  entries.forEach((e, i) => {
    const p = offset + 2 + i * 12;
    view.setUint16(p, e.tag, true);
    view.setUint16(p + 2, e.type, true);
    view.setUint32(p + 4, e.count, true);
    if (e.data.length <= 4) {
      bytes.set(e.data, p + 8);
    } else {
      view.setUint32(p + 8, dataOff, true);
      bytes.set(e.data, dataOff);
      dataOff += pad(e.data.length);
    }
  });
  view.setUint32(offset + 2 + entries.length * 12, 0, true);
}

export interface ExifOptions {
  telemetry?: Telemetry;
  stripGps: boolean;
  stripSerials: boolean;
  software?: string;
}

export function buildExif(opts: ExifOptions): Uint8Array {
  const t = opts.telemetry;
  const ifd0: Entry[] = [];
  const exif: Entry[] = [];
  const gps: Entry[] = [];

  if (t?.make) ifd0.push(ascii(0x010f, t.make));
  if (t?.model) ifd0.push(ascii(0x0110, t.model));
  ifd0.push(ascii(0x0131, opts.software ?? "KROMA // LABS"));

  if (t?.exposureTime) {
    exif.push(rationals(0x829a, [t.exposureTime >= 1 ? [t.exposureTime, 1] : [1, 1 / t.exposureTime]]));
  }
  if (t?.aperture) exif.push(rationals(0x829d, [toRational(t.aperture, 100)]));
  if (t?.iso) exif.push(short(0x8827, t.iso));
  if (t?.captured) {
    const d = new Date(t.captured);
    if (!Number.isNaN(d.getTime())) {
      const z = (n: number) => String(n).padStart(2, "0");
      exif.push(
        ascii(
          0x9003,
          `${d.getFullYear()}:${z(d.getMonth() + 1)}:${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`,
        ),
      );
    }
  }
  if (t?.focalLength) exif.push(rationals(0x920a, [toRational(t.focalLength, 100)]));
  exif.push(short(0xa001, 1)); // ColorSpace = sRGB
  if (t?.focal35) exif.push(short(0xa405, t.focal35));
  if (t?.lens) exif.push(ascii(0xa434, t.lens));
  if (!opts.stripSerials && t?.serials?.[0]) exif.push(ascii(0xa431, t.serials[0]));

  if (!opts.stripGps && t?.gps) {
    gps.push({ tag: 0x0000, type: BYTE, count: 4, data: new Uint8Array([2, 3, 0, 0]) });
    gps.push(ascii(0x0001, t.gps.lat >= 0 ? "N" : "S"));
    gps.push(rationals(0x0002, dms(t.gps.lat)));
    gps.push(ascii(0x0003, t.gps.lon >= 0 ? "E" : "W"));
    gps.push(rationals(0x0004, dms(t.gps.lon)));
  }

  // Pointer entries are LONGs (inline), so sizes are known before values.
  ifd0.push(long(0x8769, 0));
  if (gps.length) ifd0.push(long(0x8825, 0));

  const o0 = 8;
  const oExif = o0 + ifdSize(ifd0);
  const oGps = oExif + ifdSize(exif);
  const total = oGps + (gps.length ? ifdSize(gps) : 0);

  ifd0.find((e) => e.tag === 0x8769)!.data = long(0, oExif).data;
  if (gps.length) ifd0.find((e) => e.tag === 0x8825)!.data = long(0, oGps).data;

  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49, 0x2a, 0x00]); // "II*\0" little-endian TIFF
  view.setUint32(4, o0, true);
  writeIfd(view, bytes, o0, ifd0);
  writeIfd(view, bytes, oExif, exif);
  if (gps.length) writeIfd(view, bytes, oGps, gps);
  return bytes;
}

/** Splice an APP1/Exif segment into a JPEG right after SOI (+ JFIF APP0 if present). */
export function insertExif(jpeg: ArrayBuffer, tiff: Uint8Array): ArrayBuffer {
  const src = new Uint8Array(jpeg);
  if (src[0] !== 0xff || src[1] !== 0xd8) return jpeg;
  let at = 2;
  if (src[2] === 0xff && src[3] === 0xe0) at = 4 + ((src[4] << 8) | src[5]);
  const header = enc.encode("Exif\0\0");
  const segLen = 2 + header.length + tiff.length;
  if (segLen > 0xffff) return jpeg;
  const out = new Uint8Array(src.length + 2 + segLen);
  out.set(src.subarray(0, at), 0);
  out.set([0xff, 0xe1, segLen >> 8, segLen & 0xff], at);
  out.set(header, at + 4);
  out.set(tiff, at + 4 + header.length);
  out.set(src.subarray(at), at + 2 + segLen);
  return out.buffer;
}
