// Native ffmpeg / ffprobe helpers: everything the suite claims about a file is
// read back from the bytes the browser downloaded, never from the UI.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX = 1024 * 1024 * 1024;
export const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const fileHash = (f) => sha256(fs.readFileSync(f));

export const ffmpeg = (args, input) =>
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { input, maxBuffer: MAX });
const ffprobe = (args) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", ...args], { maxBuffer: MAX }));

/** Streams + per-packet timing of an MP4/MOV. */
export function probe(file) {
  const { streams, format } = ffprobe(["-show_streams", "-show_format", file]);
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");
  const packets = ffprobe(["-select_streams", "v:0", "-show_entries", "packet=pts,flags", file]).packets;
  const pts = packets.map((p) => Number(p.pts)).sort((a, b) => a - b);
  const deltas = new Set(pts.slice(1).map((v, i) => v - pts[i]));
  const frames = [...packets].sort((a, b) => Number(a.pts) - Number(b.pts));
  return {
    video,
    audio,
    duration: Number(format.duration),
    bytes: Number(format.size),
    tags: format.tags ?? {},
    frames: packets.length,
    /** One single frame duration in the whole file. */
    constant: deltas.size === 1,
    keyframes: frames.flatMap((p, i) => (p.flags.includes("K") ? [i] : [])),
  };
}

/** One frame of a file (or of a JPEG / PNG buffer) as raw pixels. `pixFmt` "yuv420p10le" returns Uint16 samples. */
export function decode(source, { frame = 0, pixFmt = "rgb24" } = {}) {
  const file = Buffer.isBuffer(source) ? path.join(os.tmpdir(), `kroma-e2e-${process.pid}.img`) : source;
  if (file !== source) fs.writeFileSync(file, source);
  const { streams } = ffprobe(["-select_streams", "v:0", "-show_entries", "stream=width,height", file]);
  const { width, height } = streams[0];
  const vf = frame ? ["-vf", `select=eq(n\\,${frame})`] : [];
  const raw = ffmpeg(["-i", file, ...vf, "-frames:v", "1", "-pix_fmt", pixFmt, "-f", "rawvideo", "-"]);
  if (file !== source) fs.rmSync(file);
  const data = /10le$/.test(pixFmt) ? new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)) : raw;
  return { width, height, data };
}

/** Mean colour inside a rect given in 0..1 coordinates (rgb24 images). */
export function patch(img, [x, y, w, h]) {
  const sum = [0, 0, 0];
  let n = 0;
  const x1 = Math.round((x + w) * img.width), y1 = Math.round((y + h) * img.height);
  for (let j = Math.round(y * img.height); j < y1; j++)
    for (let i = Math.round(x * img.width); i < x1; i++, n++)
      for (let c = 0; c < 3; c++) sum[c] += img.data[(j * img.width + i) * 3 + c];
  return sum.map((v) => v / n);
}

/** Mean Y / U / V code values inside a rect (planar 4:2:0, 8 or 10 bit). */
export function patchYuv(img, [x, y, w, h]) {
  const { width: W, height: H, data } = img;
  const plane = (offset, pw, ph) => {
    let sum = 0, n = 0;
    for (let j = Math.ceil(y * ph); j < Math.floor((y + h) * ph); j++)
      for (let i = Math.ceil(x * pw); i < Math.floor((x + w) * pw); i++, n++) sum += data[offset + j * pw + i];
    return sum / n;
  };
  return [plane(0, W, H), plane(W * H, W / 2, H / 2), plane(W * H * 1.25, W / 2, H / 2)];
}

export const chroma = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b);
export const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Mean absolute difference between two decoded frames. */
export function mad(a, b) {
  if (a.data.length !== b.data.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) sum += Math.abs(a.data[i] - b.data[i]);
  return sum / a.data.length;
}

/** High-frequency energy: mean |pixel − right neighbour| of the green channel in a rect. */
export function detail(img, [x, y, w, h] = [0, 0, 1, 1]) {
  let sum = 0, n = 0;
  for (let j = Math.round(y * img.height); j < Math.round((y + h) * img.height); j++)
    for (let i = Math.round(x * img.width); i < Math.round((x + w) * img.width) - 1; i++, n++) {
      const o = (j * img.width + i) * 3 + 1;
      sum += Math.abs(img.data[o] - img.data[o + 3]);
    }
  return sum / n;
}

/** Centroid (pixels) of everything `match` accepts. */
export function centroid(img, match) {
  let sx = 0, sy = 0, n = 0;
  for (let j = 0; j < img.height; j++)
    for (let i = 0; i < img.width; i++) {
      const o = (j * img.width + i) * 3;
      if (!match(img.data[o], img.data[o + 1], img.data[o + 2])) continue;
      sx += i;
      sy += j;
      n++;
    }
  return { x: sx / n, y: sy / n, n };
}

/** The JPEG's own segments, up to the first scan: [{ marker, body }]. */
export function jpegSegments(buf) {
  const out = [];
  for (let p = 2; p + 4 <= buf.length && buf[p] === 0xff && buf[p + 1] !== 0xda; ) {
    const len = buf.readUInt16BE(p + 2);
    out.push({ marker: buf[p + 1], at: p, body: buf.subarray(p + 4, p + 2 + len) });
    p += 2 + len;
  }
  return out;
}

/** Second image listed in the MPF index, or null. */
export function mpfSecond(buf) {
  const seg = jpegSegments(buf).find((s) => s.marker === 0xe2 && s.body.subarray(0, 4).toString("latin1") === "MPF\0");
  if (!seg) return null;
  const tiff = seg.at + 8;
  const le = buf.toString("latin1", tiff, tiff + 2) === "II";
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const ifd = tiff + u32(tiff + 4);
  for (let i = 0; i < u16(ifd); i++) {
    const e = ifd + 2 + i * 12;
    if (u16(e) !== 0xb002) continue;
    const at = tiff + u32(e + 8) + 16;
    const start = tiff + u32(at + 8);
    return buf.subarray(start, start + u32(at + 4));
  }
  return null;
}
