import "./_ts.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const D = await import("../../src/engine/deliveryProfiles.ts");
const { platformById } = await import("../../src/engine/smartCompressor.ts");
const { buildVideoGraph, parseProbe } = await import("../../src/engine/videoEngine.ts");

const state = (p = {}) => ({ platformId: "tiktok", philosophy: "hdr", override: { ...D.DEFAULT_OVERRIDE, ...p.override }, hdr: "preserve", cfrLock: true, dither: false, sharpenOutput: true, ...p, ...(p.override ? { override: { ...D.DEFAULT_OVERRIDE, ...p.override } } : {}) });
const hlg = { codec: "hvc1", width: 2160, height: 3840, rotation: 90, fps: 60, bitDepth: 10, transfer: "hlg", dolbyVision: true };
const sdr = { ...hlg, transfer: "sdr", bitDepth: 8, dolbyVision: false, fps: 30 };
const plan = (id, s, src, mt = true, mb = null) => D.resolveVideoPlan(platformById(id), s, mb, 10, src, mt);

test("HDR profiles: 10-bit HLG only when everything allows it", () => {
  const p = plan("tiktok", state(), hlg);
  assert.deepEqual([p.output, p.codec, p.pixFmt, p.frame, p.fpsCap, p.cfr60, p.gop], ["hlg", "hevc", "yuv420p10le", { w: 2160, h: 3840 }, 60, true, 60]);
  assert.deepEqual(p.hdr, { input: "hlg", output: "hlg" });
  assert.deepEqual(plan("ig-reels", state({ platformId: "ig-reels" }), hlg).frame, { w: 1440, h: 2560 });
  assert.deepEqual(plan("ig-reels", state({ platformId: "ig-reels", override: { res: "1080" } }), hlg).frame, { w: 1080, h: 1920 });
  // HDR stays 60 CFR even with the lock off or a 30 fps override
  assert.equal(plan("tiktok", state({ cfrLock: false, override: { fps: "30" } }), hlg).cfr60, true);
});

test("no fake HDR, and every fallback is said out loud", () => {
  const fake = plan("tiktok", state(), sdr);
  assert.deepEqual([fake.output, fake.codec, fake.hdr, fake.frame.w], ["sdr", "h264", undefined, 2160]);
  assert.match(fake.notes.join(), /no fake HDR/);
  const st = plan("tiktok", state(), hlg, false);
  assert.deepEqual([st.output, st.codec, st.hdr], ["sdr", "h264", { input: "hlg", output: "sdr" }]);
  assert.match(st.notes.join(), /isn't available/);
  assert.equal(plan("tiktok", state({ hdr: "sdr" }), hlg).hdr.output, "sdr");
  const sweet = plan("ig-reels", state({ platformId: "ig-reels", philosophy: "sweet" }), hlg);
  assert.deepEqual([sweet.output, sweet.hdr.output], ["sdr", "sdr"]);
  assert.match(sweet.summary, /BT\.709/);
});

test("cfr lock, HEVC override, X fallback, 4K advisory", () => {
  assert.equal(plan("tiktok", state({ philosophy: "sweet" }), sdr).cfr60, true);
  assert.equal(plan("tiktok", state({ philosophy: "sweet", override: { fps: "30" } }), sdr).cfr60, false);
  assert.equal(plan("tiktok", state({ philosophy: "sweet", override: { codec: "hevc" } }), sdr).codec, "hevc");
  assert.equal(plan("tiktok", state({ philosophy: "sweet", override: { codec: "hevc" } }), sdr, false).codec, "h264");
  assert.equal(D.profileFor("x", "hdr").id, "x-sweet");
  assert.deepEqual(D.profilesOf("instagram").map((p) => p.id), ["ig-sweet", "ig-max", "ig-hdr"]);
  assert.equal(D.igFourKRisk("ig-reels", state({ platformId: "ig-reels" })), false);
  assert.equal(D.igFourKRisk("ig-reels", state({ platformId: "ig-reels", override: { res: "2160" } })), true);
  assert.ok(D.estimateSeconds(plan("tiktok", state(), hlg), 10) > D.estimateSeconds(plan("ig-reels", state({ platformId: "ig-reels" }), hlg), 10));
});

const LOG = (info, rot = "") => `Input #0, mov, from 'input.mov':\n  Duration: 00:00:02.00, start: 0.000000, bitrate: 1 kb/s\n  Stream #0:0[0x1](und): Video: ${info}, 43409 kb/s, 60 fps, 60 tbr, 15360 tbn (default)\n${rot}  Stream #0:1: Audio: aac`;

test("probe reads colour tags and applies rotation", () => {
  const p = parseProbe(LOG("hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67, progressive), 3840x2160 [SAR 1:1 DAR 16:9]", "    Side data:\n      displaymatrix: rotation of -90.00 degrees\n"));
  assert.deepEqual([p.width, p.height, p.matrix, p.range, p.hdr, p.fps, p.durationSec], [2160, 3840, "bt2020nc", "tv", true, 60, 2]);
  const q = parseProbe(LOG("h264 (High) (avc1 / 0x31637661), yuvj420p(pc, smpte170m, progressive), 640x480"));
  assert.deepEqual([q.width, q.height, q.matrix, q.range, q.hdr], [640, 480, "smpte170m", "pc", false]);
});

test("graph: a rotated 9:16 clip takes the direct path, HDR never touches 8-bit filters", () => {
  const base = { sharpen: 10, vignette: -30, grain: 10, dither: true, outputSharpen: true, cfr60: true, lutCube: "x", hdr: { input: "hlg", output: "hlg" } };
  const probe = { fps: 60, width: 2160, height: 3840, hdr: true, matrix: "bt2020nc", range: "tv" };
  const direct = buildVideoGraph(probe, { ...base, frame: { w: 1080, h: 1920, mode: "ambient" } });
  assert.doesNotMatch(direct.graph, /boxblur/);
  const wide = buildVideoGraph({ ...probe, width: 3840, height: 2160 }, { ...base, frame: { w: 1080, h: 1920, mode: "ambient" } });
  assert.match(wide.graph, /boxblur/);
  for (const g of [direct.graph, wide.graph]) assert.doesNotMatch(g, /noise=|vignette=|[,\]]eq=|format=yuv420p[,[]|bt709/);
  assert.deepEqual(wide.assets.map((a) => a.name), ["vignette.raw", "grain.raw"]);
});
