import "./_ts.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { transformPixel, bakeHdrCube, hlgToLinear, linearToHlg, sampleCube, srgbToHlg } = await import("../../src/engine/hdr.ts");
const { srgbDecode, srgbEncode } = await import("../../src/engine/colorScience.ts");

const grade = (fn, size = 33) => {
  const data = new Float32Array(size ** 3 * 3);
  let i = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++, i += 3) data.set(fn([r, g, b].map((v) => v / (size - 1))), i);
  return { title: "t", size, data };
};
const neutral = grade((c) => c);
const near = (a, b, eps, msg) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `${msg}: ${a} vs ${b}`));
const steps = [0, 0.05, 0.13, 0.25, 0.38, 0.5, 0.62, 0.75, 0.88, 1];
const all = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => [r, g, b])));

test("HLG transfer round-trips, 75 % = 203 nits", () => {
  for (const c of all) near(linearToHlg(hlgToLinear(c)), c, 1e-5, "hlg");
  near(hlgToLinear([0.75, 0.75, 0.75]), [1, 1, 1], 0.01, "reference white");
});

test("neutral grade is an identity in HLG, saturated BT.2020 included", () => {
  for (const c of all) {
    near(transformPixel(c, { input: "hlg", output: "hlg" }), c, 1e-4, "no grade");
    // HLG is a square root near black, so judge those codes in light (1e-5 of peak), the rest within one 10-bit step.
    const out = transformPixel(c, { input: "hlg", output: "hlg", grade: neutral });
    out.forEach((v, i) => assert.ok(Math.abs(v - c[i]) < 1 / 1023 || Math.abs(v * v - c[i] * c[i]) < 3e-5, `identity grade: ${c} → ${out}`));
  }
});

test("SDR: 75 % HLG lands on near-white, 38 % on mid grey", () => {
  const white = transformPixel([0.75, 0.75, 0.75], { input: "hlg", output: "sdr" });
  assert.ok(white[0] > 0.92 && white[0] < 0.97, `white ${white}`);
  const grey = transformPixel([0.38, 0.38, 0.38], { input: "hlg", output: "sdr" });
  assert.ok(grey[0] > 0.36 && grey[0] < 0.43, `grey ${grey}`);
  assert.ok(transformPixel([1, 1, 1], { input: "hlg", output: "sdr" })[0] > 0.995);
});

test("greys stay neutral and strictly monotonic", () => {
  for (const [input, output] of [["hlg", "hlg"], ["hlg", "sdr"], ["pq", "hlg"], ["pq", "sdr"]]) {
    let last = -1;
    for (let i = 0; i <= 1023; i++) {
      const v = i / 1023;
      const [r, g, b] = transformPixel([v, v, v], { input, output });
      assert.ok(Math.abs(r - g) < 1e-3 && Math.abs(g - b) < 1e-3, `${input}→${output} tint at ${v}`);
      assert.ok(g >= last, `${input}→${output} dips at ${v}`);
      last = g;
    }
  }
});

test("a brightening grade does not clip HLG highlights", () => {
  const lift = grade((c) => c.map((v) => srgbEncode(Math.min(1, srgbDecode(v) * 1.2))));
  const at = (v) => transformPixel([v, v, v], { input: "hlg", output: "hlg", grade: lift })[1];
  assert.ok(at(0.4) > 0.42);
  assert.ok(at(0.8) < at(0.9) && at(0.9) < at(0.97) && at(0.97) < at(1));
  assert.ok(at(1) > 0.99);
});

test("B&W grade leaves no wide-gamut colour behind", () => {
  const bw = grade((c) => Array(3).fill(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]));
  for (const c of [[0.7, 0, 0], [0, 0.8, 0], [0.1, 0.2, 0.9]]) {
    const [r, g, b] = transformPixel(c, { input: "hlg", output: "hlg", grade: bw });
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 2e-3, `${[r, g, b]}`);
  }
});

test("PQ in: 203 nits → HLG 75 %, 1000+ nits stays below clip", () => {
  const w = transformPixel([0.58069, 0.58069, 0.58069], { input: "pq", output: "hlg" });
  near(w, [0.75, 0.75, 0.75], 0.003, "PQ white");
  const k = transformPixel([0.7518, 0.7518, 0.7518], { input: "pq", output: "hlg" })[0]; // 1000 nits
  const x = transformPixel([1, 1, 1], { input: "pq", output: "hlg" })[0];
  assert.ok(k > 0.95 && k < x && x <= 1);
});

test("the baked cube matches the maths between nodes", () => {
  const lut = bakeHdrCube({ input: "hlg", output: "sdr", grade: neutral });
  assert.equal(lut.size, 65);
  for (const c of [[0.41, 0.37, 0.33], [0.71, 0.69, 0.6], [0.2, 0.45, 0.3]]) near(sampleCube(lut, c), transformPixel(c, { input: "hlg", output: "sdr" }), 0.004, "cube");
});

test("pad colours keep their displayed brightness", () => {
  const p = srgbToHlg([0x0d / 255, 0x0d / 255, 0x0f / 255]);
  assert.ok(p.every((v) => v > 0.07 && v < 0.12), `${p}`);
});
