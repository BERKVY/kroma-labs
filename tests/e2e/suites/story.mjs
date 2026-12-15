// Photo → 6 s music-story MP4.
import { MARKER } from "../lib/fixtures.mjs";
import { centroid, decode, mad, probe } from "../lib/media.mjs";

const orange = (r, g, b) => r > 200 && g > 90 && g < 180 && b < 90;

export default async function story(t) {
  const st = await t.studio();
  await st.import(t.fx.story);
  const button = st.page.getByRole("button", { name: "Export as Story Video" });

  for (const [label, zoom] of [["Gentle zoom 3%", 1.03], ["Static 0%", 1]]) {
    await st.option("Story motion", label);
    const file = await st.download(() => button.click());
    const p = probe(file);
    const v = p.video;
    t.equal(`${label}: 1080×1920, 360 frames, 60/1 CFR`, [v.width, v.height, p.frames, v.avg_frame_rate, p.constant], [1080, 1920, 360, "60/1", true]);
    t.near(`${label}: 6.000 s`, Number(v.duration), 6, 0.0005);
    t.equal(`${label}: H.264 High, 8-bit BT.709`, [v.codec_name, v.profile, v.pix_fmt, v.color_space, v.color_transfer, v.color_primaries], ["h264", "High", "yuv420p", "bt709", "bt709", "bt709"]);
    t.equal(`${label}: keyframe every second`, p.keyframes, [0, 60, 120, 180, 240, 300]);
    t.check(`${label}: silent audio track`, p.audio?.codec_name === "aac" && p.audio.sample_rate === "48000" && p.audio.channels === 2);

    const [first, last] = [decode(file), decode(file, { frame: 359 })];
    const [a, b] = [centroid(first, orange), centroid(last, orange)];
    const grown = (540 - b.x) / (540 - a.x);
    t.near(`${label}: end size over start size`, grown, zoom, 0.002);
    t.near(`${label}: starts on the untouched frame`, a.x, (MARKER[0] + MARKER[2] / 2) * 1080, 1.5);
    const d = mad(first, last);
    t.check(zoom > 1 ? `${label}: really moves` : `${label}: does not move`, zoom > 1 ? d > 1 : d < 0.6, `mean change ${d.toFixed(2)} codes`);
  }
  t.check("summary offers the phone hand-off", await st.page.getByRole("button", { name: "Send to iPhone (QR)" }).isVisible());
  await t.shot(st.page, "story_summary");
}
