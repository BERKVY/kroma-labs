import "./_ts.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.ImageData ??= class { constructor(d, w, h) { this.data = d; this.width = w; this.height = h; } };
const { nightDither, outputSharpen } = await import("../../src/engine/smartCompressor.ts");

const image = (w, h, fn) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...fn(x, y), 255], (y * w + x) * 4);
  return new ImageData(d, w, h);
};
const stats = (a, b) => {
  let sum = 0, sq = 0, max = 0;
  for (let i = 0; i < a.data.length; i += 4) { const d = b.data[i] - a.data[i]; sum += d; sq += d * d; max = Math.max(max, Math.abs(d)); }
  const n = a.data.length / 4;
  return { mean: sum / n, sd: Math.sqrt(sq / n), max };
};

test("unsharp is 18 % of the Gaussian detail and keeps chroma", () => {
  const edge = image(16, 4, (x) => (x < 8 ? [60, 40, 20] : [180, 160, 140]));
  const out = outputSharpen(edge);
  const at = (x) => [...out.data.slice(x * 4, x * 4 + 3)];
  assert.deepEqual(at(2), [60, 40, 20]);
  // σ 0.6 leaks 16.8 % across the edge: 120 × 0.168 × 0.18 ≈ 3.6
  assert.deepEqual(at(8), [184, 164, 144]);
  assert.deepEqual(at(7), [56, 36, 16]);
});

test("night dither touches smooth shadows only", () => {
  const dark = stats(image(128, 128, () => [30, 32, 45]), nightDither(image(128, 128, () => [30, 32, 45])));
  assert.ok(dark.max <= 4 && dark.sd > 1 && dark.sd < 2 && Math.abs(dark.mean) < 0.05, JSON.stringify(dark));
  for (const c of [[150, 150, 150], [250, 250, 250], [0, 0, 0]]) assert.equal(stats(image(32, 32, () => c), nightDither(image(32, 32, () => c))).max, 0);
  const tex = image(64, 64, (x) => ((x >> 1) & 1 ? [20, 20, 20] : [60, 60, 60]));
  assert.equal(stats(tex, nightDither(tex)).max, 0);
  const a = nightDither(image(16, 16, () => [30, 30, 30])), b = nightDither(image(16, 16, () => [30, 30, 30]));
  assert.deepEqual(a.data, b.data);
});
