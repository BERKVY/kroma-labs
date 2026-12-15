import "./_ts.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { probeMp4 } = await import("../../src/engine/mp4Probe.ts");

const u = (n, v) => { const b = Buffer.alloc(n); b.writeUIntBE(v, 0, n); return b; };
const box = (type, ...body) => { const b = Buffer.concat(body); return Buffer.concat([u(4, b.length + 8), Buffer.from(type, "latin1"), b]); };
const zero = (n) => Buffer.alloc(n);
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32BE(v); return b; };
const MATRIX = { 0: [1, 0, 0, 1], 90: [0, 1, -1, 0], 180: [-1, 0, 0, -1], 270: [0, -1, 1, 0] };

function movie({ rotation = 0, transfer = 18, prim = 9, depth = 10, entry = "hvc1", dv, stts = [[120, 10]], scale = 600, colr = true } = {}) {
  const [a, b, c, d] = MATRIX[rotation];
  const tkhd = box("tkhd", zero(40), i32(a * 65536), i32(b * 65536), zero(4), i32(c * 65536), i32(d * 65536), zero(16), zero(8));
  const ticks = stts.reduce((n, [k, v]) => n + k * v, 0);
  const mdhd = box("mdhd", zero(12), u(4, scale), u(4, ticks), zero(4));
  const hdlr = (t) => box("hdlr", zero(8), Buffer.from(t), zero(12));
  const hvcC = box("hvcC", zero(17), u(1, 0xf8 | (depth - 8)), zero(5));
  const extra = [hvcC, ...(colr ? [box("colr", Buffer.from("nclx"), u(2, prim), u(2, transfer), u(2, 9), zero(1))] : []), ...(dv === undefined ? [] : [box("dvvC", zero(4), u(1, dv << 4), zero(19))])];
  const sample = box(entry, zero(24), u(2, 3840), u(2, 2160), zero(50), ...extra);
  const stbl = box("stbl", box("stsd", zero(4), u(4, 1), sample), box("stts", zero(4), u(4, stts.length), ...stts.flatMap(([k, v]) => [u(4, k), u(4, v)])));
  const audio = box("trak", tkhd, box("mdia", mdhd, hdlr("soun")));
  return Buffer.concat([box("ftyp", Buffer.from("qt  "), zero(4)), u(4, 1), Buffer.from("mdat"), u(4, 0), u(4, 16 + 5000), zero(5000), box("moov", box("mvhd", zero(100)), audio, box("trak", tkhd, box("mdia", mdhd, hdlr("vide"), box("minf", stbl))))]);
}
const probe = (o) => probeMp4(new Blob([movie(o)]));

test("iPhone style: moov last, 64-bit mdat, rotated HLG Dolby Vision", async () => {
  assert.deepEqual(await probe({ rotation: 90, dv: 4 }), { codec: "hvc1", width: 2160, height: 3840, rotation: 90, fps: 60, bitDepth: 10, transfer: "hlg", primaries: "bt2020", dolbyVision: true, durationSec: 2 });
});
test("PQ, SDR and colr-less Dolby Vision", async () => {
  assert.equal((await probe({ transfer: 16 })).transfer, "pq");
  const sdr = await probe({ transfer: 1, prim: 1, depth: 8, rotation: 180 });
  assert.deepEqual([sdr.transfer, sdr.bitDepth, sdr.width, sdr.rotation, sdr.dolbyVision], ["sdr", 8, 3840, 180, false]);
  assert.equal((await probe({ colr: false, dv: 4 })).transfer, "hlg");
  assert.equal((await probe({ colr: false })).transfer, "sdr");
});
test("cadence: dropped frames don't skew it, rounded timescales average", async () => {
  assert.equal((await probe({ stts: [[100, 10], [1, 20], [99, 10]] })).fps, 60);
  assert.equal((await probe({ scale: 1000, stts: [[2, 17], [1, 16]] })).fps, 60);
  assert.equal((await probe({ scale: 30000, stts: [[50, 1001]] })).fps, 29.97);
});
test("anything else is null", async () => {
  assert.equal(await probeMp4(new Blob(["hello world, not a movie"])), null);
  assert.equal(await probeMp4(new Blob([movie({}).subarray(0, 5200)])), null);
  assert.equal(await probeMp4(new Blob([])), null);
});
