// Synthetic media, generated at run time into a temp folder (nothing is committed).
import fs from "node:fs";
import path from "node:path";
import { ffmpeg } from "./media.mjs";

/** Solid HLG code-value patches [x, y, w, h] of the upright 1080×1920 picture → 10-bit Y, U, V. */
export const HLG_PATCHES = {
  white203: { rect: [0.1, 0.05, 0.3, 0.1], yuv: [721, 512, 512] }, // 75 % HLG = BT.2408 diffuse white
  grey: { rect: [0.1, 0.2, 0.3, 0.1], yuv: [397, 512, 512] }, // 38 % HLG = 18 % grey card
  highlight: { rect: [0.1, 0.35, 0.3, 0.1], yuv: [897, 512, 512] }, // 95 % HLG, far above SDR white
  red2020: { rect: [0.1, 0.5, 0.3, 0.1], yuv: [360, 420, 700] },
};

/** Draw an rgb24 picture with a per-pixel callback and store it. */
function picture(file, w, h, colour, extra = []) {
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = colour(x / w, y / h, x, y);
      for (let i = 0; i < 3; i++) px[(y * w + x) * 3 + i] = Math.max(0, Math.min(255, Math.round(c[i])));
    }
  ffmpeg(["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-i", "-", ...extra, file], px);
  return file;
}

const inside = ([x, y, w, h], u, v) => u >= x && u < x + w && v >= y && v < y + h;
const enc = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255;
const dec = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Deterministic noise, so every run exports the same bytes. */
function noise(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
  };
}

/** Neutral steps in the cast scene, left → right. */
export const CAST_GREYS = [0.1, 0.3, 0.5, 0.7].map((x) => [x + 0.02, 0.1, 0.14, 0.2]);
export const NEON = {
  blue: { rect: [0.05, 0.05, 0.25, 0.2], rgb: [12, 40, 255] },
  purple: { rect: [0.37, 0.05, 0.25, 0.2], rgb: [170, 0, 255] },
  red: { rect: [0.7, 0.05, 0.25, 0.2], rgb: [255, 0, 70] },
  skinLight: { rect: [0.05, 0.4, 0.25, 0.2], rgb: [224, 172, 145] },
  skinMid: { rect: [0.37, 0.4, 0.25, 0.2], rgb: [198, 134, 103] },
  skinDark: { rect: [0.7, 0.4, 0.25, 0.2], rgb: [120, 72, 50] },
  grey: { rect: [0.05, 0.75, 0.9, 0.15], rgb: [128, 128, 128] },
};
/** Orange marker in the story photo: its drift measures the push-in. */
export const MARKER = [0.1, 0.1, 0.08, 0.045];

export function makeFixtures(dir) {
  const f = (n) => path.join(dir, n);
  const out = {};

  // ----------------------------------------------------------- photos --
  const n1 = noise(7);
  out.photo = picture(f("plain.jpg"), 1600, 2000, (u, v, x, y) => {
    const t = 18 * Math.sin(x / 3) * Math.cos(y / 5) + n1() * 10;
    return [60 + 150 * u + t, 80 + 100 * v + t, 190 - 120 * u + t];
  }, ["-q:v", "2"]);
  const n2 = noise(11);
  out.second = picture(f("second.jpg"), 1200, 900, (u, v) => [200 * v + n2() * 8, 120 + n2() * 8, 220 * u + n2() * 8], ["-q:v", "2"]);
  out.wide = picture(f("wide.jpg"), 3240, 1350, (u, v, x) => [255 * u, 255 * v, x % 2 ? 90 : 110], ["-q:v", "1"]);
  // 9:16 so it fills the story frame 1:1.
  out.story = picture(f("story.png"), 1080, 1920, (u, v, x, y) => {
    if (inside(MARKER, u, v)) return [255, 140, 0];
    const t = ((x >> 4) + (y >> 4)) % 2 ? 14 : 0;
    return [30 + t, 50 + 90 * v + t, 90 + 60 * u + t];
  });

  // ------------------------------------------------------------- Labs --
  const warm = [1, 0.74, 0.4]; // tungsten, linear light
  out.cast = picture(f("cast.png"), 1080, 1350, (u, v) => {
    const i = CAST_GREYS.findIndex((r) => inside(r, u, v));
    const base = i >= 0 ? [0.08, 0.2, 0.4, 0.65][i] : v > 0.6 ? 0.12 + 0.3 * u : 0.25;
    return warm.map((k) => enc(base * k));
  });
  out.neon = picture(f("neon.png"), 1080, 1350, (u, v) => Object.values(NEON).find((p) => inside(p.rect, u, v))?.rgb ?? [16, 14, 20]);
  const n3 = noise(23);
  out.night = picture(f("night.png"), 1080, 1350, (u, v) => {
    const b = v > 0.5 ? (u > 0.5 ? 70 : 34) : 26;
    return [b + n3() * 30, b + n3() * 30, b + 8 + n3() * 30];
  });
  out.lamp = picture(f("lamp.png"), 1080, 1350, (u, v) => (Math.hypot((u - 0.5) * 1080, (v - 0.4) * 1350) < 90 ? [255, 250, 240] : [10, 10, 12]));
  const tilt = Math.tan((5 * Math.PI) / 180);
  out.horizon = picture(f("horizon.png"), 1080, 1350, (u, v, x, y) => (y - 675 > (x - 540) * tilt ? [30, 60, 90] : [190, 205, 225]));
  // Smooth dark sky: the case "night dither" exists for.
  out.sky = picture(f("sky.png"), 1080, 1350, (u, v) => [14 + 22 * v, 18 + 26 * v, 34 + 34 * v]);

  // --------------------------------------------------------- gain map --
  out.ultraHdr = ultraHdrJpeg(dir);

  // ------------------------------------------------------------ video --
  out.hlg = hlgClip(dir, "hlg_portrait.mov", 1.5);
  out.hlgShort = hlgClip(dir, "hlg_short.mov", 0.4);
  out.sdr30 = f("sdr30.mp4");
  ffmpeg([
    "-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=1.5", "-f", "lavfi", "-i", "sine=f=440:r=44100:d=1.5",
    "-vf", "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "1", "-shortest", out.sdr30,
  ]);
  return out;
}

/**
 * What an iPhone writes: HEVC Main10 HLG, stored sideways (1920×1080) with a
 * rotation matrix, plus AAC. Known code values, so the export can be checked
 * for colour and not only for tags.
 */
function hlgClip(dir, name, seconds) {
  const W = 1920, H = 1080;
  const y = new Uint16Array(W * H), uv = [new Uint16Array((W * H) / 4), new Uint16Array((W * H) / 4)];
  // Upright (u, v) → stored pixel: the stored frame is the upright one turned 90° counter-clockwise.
  const at = (sx, sy, w, h) => [1 - (sy + 0.5) / h, (sx + 0.5) / w];
  const value = (u, v) => Object.values(HLG_PATCHES).find((p) => inside(p.rect, u, v))?.yuv ?? [180 + 260 * v, 500, 520];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) y[j * W + i] = value(...at(i, j, W, H))[0];
  for (let j = 0; j < H / 2; j++)
    for (let i = 0; i < W / 2; i++) for (const c of [0, 1]) uv[c][(j * W) / 2 + i] = value(...at(i, j, W / 2, H / 2))[c + 1];
  const raw = path.join(dir, "hlg.raw"), flat = path.join(dir, `flat_${name}`), out = path.join(dir, name);
  fs.writeFileSync(raw, Buffer.concat([y, ...uv].map((p) => Buffer.from(p.buffer))));
  ffmpeg([
    "-stream_loop", String(Math.round(seconds * 60) - 1), "-f", "rawvideo", "-pix_fmt", "yuv420p10le", "-s", `${W}x${H}`, "-r", "60", "-i", raw,
    "-f", "lavfi", "-i", `color=c=gray:s=80x80:r=60:d=${seconds}`, "-f", "lavfi", "-i", `sine=f=440:r=48000:d=${seconds}`,
    "-filter_complex", "[1:v]format=yuv420p10le[b];[0:v][b]overlay=x='200+t*700':y=200:format=yuv420p10,setparams=range=tv:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc[v]",
    "-map", "[v]", "-map", "2:a", "-frames:v", String(Math.round(seconds * 60)),
    "-c:v", "libx265", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1",
    "-x265-params", "log-level=none:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc:range=limited",
    "-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc", "-c:a", "aac", "-shortest", flat,
  ]);
  ffmpeg(["-display_rotation", "-90", "-i", flat, "-c", "copy", out]);
  fs.rmSync(raw);
  return out;
}

const bytes = (...a) => Buffer.from(a);
const segment = (marker, body) => Buffer.concat([bytes(0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255), body]);

/** Where the map boosts (a lamp in the upper left), in 0..1 of the photo. */
export const GAIN_SPOT = [0.2, 0.2, 0.2, 0.16];

/** Ultra HDR v1 JPEG: SDR primary with GContainer XMP + MPF index, gray gain map with hdrgm XMP behind it. */
function ultraHdrJpeg(dir) {
  const prim = fs.readFileSync(
    picture(path.join(dir, "gm_primary.jpg"), 1080, 1350, (u, v) => (inside(GAIN_SPOT, u, v) ? [250, 248, 240] : [60 + 60 * u, 70, 90 + 40 * v]), ["-q:v", "2"]),
  );
  const gray = fs.readFileSync(
    picture(path.join(dir, "gm_map.jpg"), 270, 338, (u, v) => (inside(GAIN_SPOT, u, v) ? [255, 255, 255] : [0, 0, 0]), ["-pix_fmt", "gray", "-q:v", "2"]),
  );
  const xmp = (attrs, body = "") =>
    Buffer.from(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description ${attrs}>${body}</rdf:Description></rdf:RDF></x:xmpmeta>`, "latin1");
  const hdrgm = 'xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0"';
  const map = Buffer.concat([gray.subarray(0, 2), segment(0xe1, xmp(`${hdrgm} hdrgm:GainMapMin="0" hdrgm:GainMapMax="2" hdrgm:Gamma="1" hdrgm:OffsetSDR="0.015625" hdrgm:OffsetHDR="0.015625" hdrgm:HDRCapacityMin="0" hdrgm:HDRCapacityMax="2" hdrgm:BaseRenditionIsHDR="False"`)), gray.subarray(2)]);
  const dirXmp = segment(0xe1, xmp(
    `${hdrgm} xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/"`,
    `<Container:Directory><rdf:Seq><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/></rdf:li><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${map.length}"/></rdf:li></rdf:Seq></Container:Directory>`,
  ));
  const mpf = Buffer.alloc(4 + 82);
  mpf.write("MPF\0MM\0*", "latin1");
  const T = 4;
  mpf.writeUInt32BE(8, T + 4);
  mpf.writeUInt16BE(3, T + 8);
  [[0xb000, 7, 4, 0x30313030], [0xb001, 4, 1, 2], [0xb002, 7, 32, 50]].forEach(([tag, type, count, value], i) => {
    const e = T + 10 + i * 12;
    mpf.writeUInt16BE(tag, e);
    mpf.writeUInt16BE(type, e + 2);
    mpf.writeUInt32BE(count, e + 4);
    mpf.writeUInt32BE(value, e + 8);
  });
  const total = prim.length + dirXmp.length + mpf.length + 4;
  mpf.writeUInt32BE(0x030000, T + 50);
  mpf.writeUInt32BE(total, T + 54);
  mpf.writeUInt32BE(map.length, T + 70);
  mpf.writeUInt32BE(total - (2 + dirXmp.length + 4 + T), T + 74);
  const out = path.join(dir, "ultrahdr.jpg");
  fs.writeFileSync(out, Buffer.concat([prim.subarray(0, 2), dirXmp, segment(0xe2, mpf), prim.subarray(2), map]));
  return out;
}

export { dec };
