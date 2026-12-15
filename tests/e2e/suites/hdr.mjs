// 10-bit HDR delivery: what the advisor promises is what ffprobe reads back.
import { HLG_PATCHES } from "../lib/fixtures.mjs";
import { decode, luma, patch, patchYuv, chroma, probe } from "../lib/media.mjs";

const LEVEL = { "4.1": 123, 5: 150, 5.1: 153, 5.2: 52 };

/** Compare one export with the advisor's line "1080×1920 · 60fps CFR · HEVC Main10@4.1 · CRF 18 · ≤20 Mb/s · HLG BT.2020". */
function matchesSpec(t, spec, p) {
  const [size, fps, codec, , , colour] = spec.split(" · ");
  const v = p.video;
  const hdr = colour === "HLG BT.2020";
  t.equal(`${size}: size as shown`, `${v.width}×${v.height}`, size);
  t.check(`${size}: cadence as shown`, fps === "60fps CFR" && v.avg_frame_rate === "60/1" && v.r_frame_rate === "60/1" && p.constant, `${v.avg_frame_rate}, constant ${p.constant}`);
  const level = codec.split("@")[1];
  t.check(`${size}: codec as shown`, hdr ? v.profile === "Main 10" && v.level === LEVEL[level] : v.profile === "High", `${codec} → ${v.codec_name} ${v.profile} level ${v.level}`);
  t.equal(
    `${size}: colour as shown`,
    [v.pix_fmt, v.color_space, v.color_transfer, v.color_primaries, v.color_range],
    hdr ? ["yuv420p10le", "bt2020nc", "arib-std-b67", "bt2020", "tv"] : ["yuv420p", "bt709", "bt709", "bt709", "tv"],
  );
}

export default async function hdr(t) {
  const st = await t.studio();
  await st.import(t.fx.hlg, t.fx.hlgShort, t.fx.sdr30);
  const panel = st.page.locator('[aria-label="HDR options"]');
  t.check("HLG clip gets an HDR badge", /HLG · 10-BIT/.test(await panel.innerText()));

  // ------------------------------------------------ 4K and 2K: short clips --
  await st.select(t.fx.hlgShort);
  await st.family("TikTok");
  await st.profile("TikTok 4K 60fps HDR Master");
  let spec = await st.spec();
  t.equal("TikTok HDR shows 4K HLG", spec, "2160×3840 · 60fps CFR · HEVC Main10@5.1 · CRF 18 · ≤60 Mb/s · HLG BT.2020");
  matchesSpec(t, spec, probe(await st.export()));

  await st.family("Instagram");
  await st.profile("IG Reels 2K / 1080p 60fps HDR");
  spec = await st.spec();
  t.equal("IG HDR starts at 2K", spec, "1440×2560 · 60fps CFR · HEVC Main10@5 · CRF 18 · ≤30 Mb/s · HLG BT.2020");
  await st.page.getByRole("tab", { name: "Color" }).click();
  await st.slider("Saturation", -100);
  const mono = await st.export();
  matchesSpec(t, spec, probe(mono));
  const [, u, v] = patchYuv(decode(mono, { pixFmt: "yuv420p10le" }), HLG_PATCHES.red2020.rect);
  t.check("the grade reaches the HDR file (saturation −100 → no chroma)", Math.abs(u - 512) < 4 && Math.abs(v - 512) < 4, `U ${u.toFixed(0)} V ${v.toFixed(0)}`);

  // ------------------------------------------------------- 1080p, in depth --
  await st.select(t.fx.hlg);
  await st.option("HDR resolution", "1080p");
  spec = await st.spec();
  t.equal("1080p switch updates the spec", spec, "1080×1920 · 60fps CFR · HEVC Main10@4.1 · CRF 18 · ≤20 Mb/s · HLG BT.2020");
  const file = await st.export();
  const p = probe(file);
  matchesSpec(t, spec, p);
  t.equal("tagged hvc1 (plays on iOS)", p.video.codec_tag_string, "hvc1");
  t.equal("90 source frames stay 90", p.frames, 90);
  t.equal("keyframe every 60 frames", p.keyframes, [0, 60]);
  t.equal("AAC 48 kHz stereo", [p.audio.codec_name, p.audio.sample_rate, p.audio.channels], ["aac", "48000", 2]);
  const img = decode(file, { pixFmt: "yuv420p10le" });
  for (const [name, { rect, yuv }] of Object.entries(HLG_PATCHES)) {
    const got = patchYuv(img, rect);
    t.check(`neutral grade keeps HLG code values: ${name}`, got.every((x, i) => Math.abs(x - yuv[i]) < 3), got.map((x) => x.toFixed(0)).join("/"));
  }
  t.check("summary says HLG 10-BIT", /HLG 10-BIT/.test(await st.summary()));

  // --------------------------------------------------------------- to SDR --
  await st.option("HDR handling", "Tone-map to SDR");
  spec = await st.spec();
  t.check("tone-map: spec turns into SDR H.264", /^1080×1920 · 60fps CFR · H\.264 High@4\.2 .*BT\.709$/.test(spec), spec);
  const sdrFile = await st.export();
  const s = probe(sdrFile);
  matchesSpec(t, spec, s);
  t.equal("tone-map: H.264", s.video.codec_name, "h264");
  const rgb = decode(sdrFile);
  // Diffuse white (203 nits) lands at ~94 % sRGB, the 18 % card at ~40 %, highlights above white.
  t.near("tone-map: diffuse white stays white", luma(patch(rgb, HLG_PATCHES.white203.rect)), 240, 5);
  t.near("tone-map: grey card keeps its brightness", luma(patch(rgb, HLG_PATCHES.grey.rect)), 101, 5);
  t.check("tone-map: highlights keep a step above white", luma(patch(rgb, HLG_PATCHES.highlight.rect)) > luma(patch(rgb, HLG_PATCHES.white203.rect)) + 5);
  t.check("tone-map: red stays saturated", chroma(patch(rgb, HLG_PATCHES.red2020.rect)) > 150, patch(rgb, HLG_PATCHES.red2020.rect).map(Math.round));
  t.check("tone-map: summary has no HDR badge", !/HLG 10-BIT/.test(await st.summary()));

  // ------------------------------------------------ SDR clip, HDR profile --
  await st.option("HDR handling", "Preserve HDR");
  await st.select(t.fx.sdr30);
  spec = await st.spec();
  const notes = await panel.innerText();
  t.check("SDR clip + HDR profile: says it stays SDR", /SDR · 8-BIT/.test(notes) && /SDR footage stays SDR/.test(notes) && /H\.264 High.*BT\.709$/.test(spec), spec);
  const h = probe(await st.export());
  matchesSpec(t, spec, h);
  t.check("SDR clip + HDR profile: no HDR badge on the result", !/HLG 10-BIT/.test(await st.summary()));
  t.equal("30 fps clip under the lock: 60 fps CFR, same length", [h.frames, h.constant, h.video.avg_frame_rate], [90, true, "60/1"]);
  await t.shot(st.page, "hdr_summary");
}
