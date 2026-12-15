// "Pro encoding tricks": every switch changes the file, in the direction it promises.
import { decode, detail, fileHash, luma, patch, probe } from "../lib/media.mjs";

const SHARPEN = /Pre-upload output sharpening/;
const DITHER = /Anti-banding night dither/;
const LOCK = /Strict 60 fps and audio lock/;

export default async function tricks(t) {
  const st = await t.studio();
  await st.import(t.fx.night, t.fx.sky, t.fx.sdr30);

  // A 0.6 px / 18 % unsharp mask only acts on pixel-level texture, so this uses the noisy frame:
  // on a smooth picture (plain.jpg) it changes the file but adds just ~0.2 % edge energy.
  const on = decode(await st.export());
  await st.toggle(SHARPEN, false);
  const off = decode(await st.export());
  const gain = detail(on) / detail(off);
  t.check("photo: sharpening adds fine detail, gently", gain > 1.02 && gain < 1.4, `${((gain - 1) * 100).toFixed(1)} % more edge energy`);

  await st.select(t.fx.sky);
  const flat = decode(await st.export());
  await st.toggle(DITHER, true);
  const file = await st.export();
  const grain = decode(file);
  const all = [0, 0, 1, 1];
  t.check("photo: night dither adds grain to a dark sky", detail(grain) > detail(flat) + 0.5, `${detail(flat).toFixed(2)} → ${detail(grain).toFixed(2)} codes`);
  t.check("photo: dither keeps the brightness", Math.abs(luma(patch(grain, all)) - luma(patch(flat, all))) < 0.5);
  t.equal("photo: dither is reproducible", fileHash(await st.export()), fileHash(file));
  await st.toggle(DITHER, false);

  // Video: a 30 fps clip, 1.5 s = 45 frames.
  await st.select(t.fx.sdr30);
  await st.family("Instagram");
  const locked = await st.export();
  const a = probe(locked);
  t.equal("video: lock on → 60 fps CFR, GOP 60", [a.frames, a.constant, a.video.avg_frame_rate, a.keyframes], [90, true, "60/1", [0, 60]]);
  t.equal("video: lock on → AAC 48 kHz stereo", [a.audio.sample_rate, a.audio.channels], ["48000", 2]);
  await st.toggle(LOCK, false);
  const spec = await st.spec();
  const soft = await st.export();
  const b = probe(soft);
  t.equal("video: lock off → source cadence", [b.frames, b.video.avg_frame_rate], [45, "30/1"]);
  t.check("video: lock off → spec no longer promises CFR", !/CFR/.test(spec), spec);
  await st.toggle(SHARPEN, true);
  const sharp = await st.export();
  const k = detail(decode(sharp)) / detail(decode(soft));
  t.check("video: sharpening adds fine detail", k > 1.005, `${((k - 1) * 100).toFixed(1)} %`);
}
