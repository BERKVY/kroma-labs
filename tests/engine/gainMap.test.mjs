import "./_ts.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const G = await import("../../src/engine/gainMap.ts");
const { GradingEngine } = await import("../../src/engine/webglPipeline.ts");

const bytes = (...a) => Uint8Array.from(a);
const cat = (...p) => Uint8Array.from(p.flatMap((x) => [...x]));
const str = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const seg = (m, body) => cat(bytes(0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255), body);
const exif = seg(0xe1, str("Exif\0\0II*\0\x08\0\0\0\0\0\0\0\0\0"));
const scan = cat(seg(0xdb, new Uint8Array(65)), seg(0xda, new Uint8Array(6)), bytes(1, 2, 3, 0xff, 0xd9));
const photo = cat(bytes(0xff, 0xd8), seg(0xe0, str("JFIF\0\x01\x01\0\0\x01\0\x01\0\0")), exif, scan);
const gray = cat(bytes(0xff, 0xd8), scan);
const offsets = { sdr: 0, hdr: 0 };

test("secondary JPEG states the same parameters in ISO and XMP form", () => {
  const jpeg = G.secondaryJpeg(gray, -0.25, 2.5, 2.882, { sdr: 1 / 64, hdr: 1 / 64 });
  const iso = G.describeSecondary(jpeg);
  assert.deepEqual([iso.min[0], iso.max[0], iso.gamma[0], iso.capacity, iso.offsets.sdr], [-0.25, 2.5, 1, 2.882, 0.015625]);
  const noIso = jpeg.slice();
  const at = Buffer.from(noIso).indexOf("urn:iso");
  noIso.set(str("xxx"), at);
  assert.deepEqual(G.describeSecondary(noIso), iso);
});

test("embed keeps the primary intact, indexes the map, and reports its exact cost", async () => {
  const map = { jpeg: G.secondaryJpeg(gray, 0, 2, 2, offsets), min: 0, max: 2 };
  const out = new Uint8Array(G.embedGainMap(photo.buffer, map));
  assert.equal(out.length, photo.length + G.gainMapBytes(map));
  const buf = Buffer.from(out);
  assert.ok(buf.includes(Buffer.from(exif)), "EXIF kept");
  assert.ok(buf.indexOf(Buffer.from(exif)) < buf.indexOf("ns.adobe.com/xap"), "EXIF first");
  assert.ok(buf.includes(`Item:Length="${map.jpeg.length}"`));
  const tiff = buf.indexOf("MPF\0MM") + 4;
  const second = tiff + buf.readUInt32BE(tiff + 74);
  assert.equal(buf.readUInt32BE(tiff + 54), second, "primary size ends where the map starts");
  assert.deepEqual([...out.subarray(second)], [...map.jpeg]);
  assert.equal(await G.hasGainMap(new Blob([out])), true);
  assert.equal(await G.hasGainMap(new Blob([photo])), false);
});

test("Apple headroom formula and unusable input", async () => {
  assert.equal(G.appleHeadroom({ maker33: 1.5, maker48: 0 }), 8);
  assert.ok(Math.abs(G.appleHeadroom({ maker33: 1.0255, maker48: 0.0016857 }) - 7.3717) < 1e-3); // real iPhone sample
  assert.equal(G.appleHeadroom({ maker33: 1 }), undefined);
  assert.equal(await G.extractGainMap(new Blob([photo])), null);
  assert.equal(await G.extractGainMap(new Blob([str("not an image at all")])), null);
  assert.equal(await G.extractGainMap(new Blob([out4()])), null);
});
const out4 = () => cat(bytes(0, 0, 0, 24), str("ftypheic"), new Uint8Array(12), bytes(0xff, 0xff, 0xff, 0xff), str("meta")); // truncated HEIC

const spot = (w, h, sx, sy, r = 6) => {
  const log2 = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x + 0.5 - sx * w, y + 0.5 - sy * h) < r) log2[y * w + x] = 2;
  return { width: w, height: h, log2, headroom: 2, offsets, origin: "apple" };
};
const centroid = (m) => {
  let s = 0, cx = 0, cy = 0;
  m.log2.forEach((v, i) => { s += v; cx += v * ((i % m.width) + 0.5); cy += v * (Math.floor(i / m.width) + 0.5); });
  return [cx / s / m.width, cy / s / m.height];
};

test("map follows matte / crop framing, zero outside the photo", () => {
  const map = spot(400, 300, 0.25, 0.5);
  const m = G.composeGainMap(map, { image: { width: 1000, height: 1000 }, foreground: { rect: { x: 100, y: 200, w: 800, h: 600 }, crop: { x: 0, y: 0, w: 1, h: 1 } } });
  assert.deepEqual([m.width, m.height], [500, 500]);
  const [x, y] = centroid(m);
  assert.ok(Math.abs(x - 0.3) < 0.003 && Math.abs(y - 0.5) < 0.003, `${x} ${y}`);
  const full = G.composeGainMap({ ...map, log2: map.log2.map(() => 1) }, { image: { width: 1000, height: 1000 }, foreground: { rect: { x: 100, y: 200, w: 800, h: 600 }, crop: { x: 0.25, y: 0, w: 0.5, h: 1 } } });
  assert.equal(full.log2[0], 0);
  assert.equal(full.log2[250 * 500 + 250], 1);
});

test("map rotates exactly like the engine's straighten", () => {
  const engine = Object.create(GradingEngine.prototype);
  Object.assign(engine, { params: { straighten: 7 }, srcW: 400, srcH: 300 });
  const [vx, vy] = engine.sourceToView(0.35, 0.4);
  const m = G.composeGainMap(spot(400, 300, 0.35, 0.4), { image: { width: 1600, height: 1200 }, foreground: { rect: { x: 0, y: 0, w: 1600, h: 1200 }, crop: { x: 0, y: 0, w: 1, h: 1 } } }, { straighten: 7 });
  const [x, y] = centroid(m);
  assert.ok(Math.abs(x - vx) < 0.002 && Math.abs(y - vy) < 0.002, `${x},${y} vs ${vx},${vy}`);
});
