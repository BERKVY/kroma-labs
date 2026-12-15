// Every Labs tool: enable → effect in the promised direction → disable → byte-identical to neutral.
import { CAST_GREYS, NEON } from "../lib/fixtures.mjs";
import { chroma, decode, detail, fileHash, luma, mad, patch } from "../lib/media.mjs";
import path from "node:path";

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const dist = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

export default async function labs(t) {
  const st = await t.studio();
  const { page } = st;
  const preview = async (name) => {
    await page.mouse.move(5, 5);
    await page.waitForTimeout(350);
    const f = path.join(t.out, `preview_${name}.png`);
    // Toasts float over the bottom of the canvas: look at the upper part only.
    const box = await page.locator('canvas[aria-label="Graded preview"]').boundingBox();
    await page.screenshot({ path: f, clip: { ...box, height: box.height * 0.75 } });
    return decode(f);
  };

  /** The whole life of one tool on one frame. `effect` gets the neutral and the treated export. */
  const tool = async (name, frame, apply, effect) => {
    await st.select(frame);
    const neutral = await st.export();
    const look = await preview("neutral");
    await st.lab(name, true);
    await apply();
    const treated = await st.export();
    effect(decode(neutral), decode(treated));
    t.check(`${name}: preview shows it`, mad(look, await preview("on")) > 0.15);
    await st.lab(name, false);
    t.equal(`${name}: off = byte-identical to neutral`, fileHash(await st.export()), fileHash(neutral));
    t.check(`${name}: preview back to neutral`, mad(look, await preview("off")) < 0.02);
  };

  await st.import(t.fx.cast, t.fx.neon, t.fx.night, t.fx.lamp, t.fx.horizon, t.fx.sky);

  await tool("Indoor Cast Fix", t.fx.cast, () => st.slider("Neutralise light", 100), (a, b) => {
    const [before, after] = [a, b].map((img) => CAST_GREYS.map((r) => patch(img, r)));
    t.check("Indoor Cast Fix: greys under yellow light turn neutral", mean(after.map(chroma)) < 0.2 * mean(before.map(chroma)), `chroma ${mean(before.map(chroma)).toFixed(0)} → ${mean(after.map(chroma)).toFixed(0)}`);
    t.check("Indoor Cast Fix: brightness holds", before.every((p, i) => Math.abs(luma(p) - luma(after[i])) < 14), before.map((p, i) => (luma(after[i]) - luma(p)).toFixed(0)).join("/"));
  });

  await tool("Neon & Stage Light Tamer", t.fx.neon, () => st.slider("Tame LED light", 100), (a, b) => {
    for (const k of ["blue", "purple", "red"]) {
      const [x, y] = [patch(a, NEON[k].rect), patch(b, NEON[k].rect)];
      t.check(`Neon Tamer: ${k} LED is less clipped`, Math.max(...y) < Math.max(...x) - 8 && chroma(y) < 0.8 * chroma(x), `${x.map(Math.round)} → ${y.map(Math.round)}`);
    }
    for (const k of ["skinLight", "skinMid", "skinDark", "grey"]) {
      const d = dist(patch(a, NEON[k].rect), patch(b, NEON[k].rect));
      t.check(`Neon Tamer: ${k} barely moves`, d < 3, `max ${d.toFixed(1)} codes`);
    }
  });

  await tool("Night & Low-Light Denoise", t.fx.night, () => st.slider("Strength", 80), (a, b) => {
    const r = [0.1, 0.1, 0.8, 0.3];
    t.check("Denoise: less noise in flat areas", detail(b, r) < 0.6 * detail(a, r), `${detail(a, r).toFixed(1)} → ${detail(b, r).toFixed(1)}`);
    const edge = (i) => luma(patch(i, [0.52, 0.7, 0.1, 0.1])) - luma(patch(i, [0.38, 0.7, 0.1, 0.1]));
    t.near("Denoise: edge contrast survives", edge(b), edge(a), 3);
  });

  await tool("CineStill Halation & Bloom", t.fx.lamp, () => st.slider("Intensity", 80), (a, b) => {
    const r = [0.6, 0.38, 0.03, 0.03]; // just outside the lamp
    const [x, y] = [patch(a, r), patch(b, r)];
    t.check("Halation: warm glow around the lamp", y[0] > x[0] + 8 && y[0] > y[2] + 4, `${x.map(Math.round)} → ${y.map(Math.round)}`);
  });

  await tool("Auto-Horizon & Composition Grid", t.fx.horizon, () => page.getByRole("button", { name: "Auto-level horizon" }).click(), (a, b) => {
    const edgeAt = (img, x) => {
      for (let y = 100; y < img.height; y++) if (img.data[(y * img.width + x) * 3] < 110) return y;
      return NaN;
    };
    const tilt = (img) => (Math.atan2(edgeAt(img, 980) - edgeAt(img, 100), 880) * 180) / Math.PI;
    t.check("Auto-Horizon: 5° tilt is levelled", Math.abs(tilt(a)) > 4.5 && Math.abs(tilt(b)) < 0.4, `${tilt(a).toFixed(2)}° → ${tilt(b).toFixed(2)}°`);
  });

  await tool("Spot Heal & Skin Smooth brush", t.fx.night, async () => {
    await page.getByRole("radio", { name: "Smooth", exact: true }).click();
    await st.slider("Smooth strength", 100);
    await st.slider("Brush size", 12);
    const box = await page.locator('canvas[aria-label="Graded preview"]').boundingBox();
    const at = (u, v) => [box.x + u * box.width, box.y + v * box.height];
    await page.mouse.move(...at(0.2, 0.25));
    await page.mouse.down();
    for (let i = 0; i < 4; i++) await page.mouse.move(...at(i % 2 ? 0.2 : 0.45, 0.25), { steps: 12 });
    await page.mouse.up();
  }, (a, b) => {
    const [painted, rest] = [[0.2, 0.22, 0.25, 0.06], [0.6, 0.8, 0.3, 0.15]];
    t.check("Brush: painted area is smoother", detail(b, painted) < 0.85 * detail(a, painted), `${detail(a, painted).toFixed(1)} → ${detail(b, painted).toFixed(1)}`);
    t.near("Brush: the rest is untouched", detail(b, rest), detail(a, rest), 0.2);
  });

  await tool("Magic Polish", t.fx.sky, () => st.slider("Magic Polish strength", 80), (a, b) => {
    const all = [0, 0, 1, 1];
    t.check("Magic Polish: lifts the shadows", luma(patch(b, all)) > luma(patch(a, all)) + 2, `${luma(patch(a, all)).toFixed(1)} → ${luma(patch(b, all)).toFixed(1)}`);
  });

  // A frame that is not open when the tool is switched off keeps its slider value: it must be inert everywhere.
  const carousel = async () => {
    await page.getByRole("button", { name: "Seamless carousel splitter" }).click();
    const zip = await st.download(() => page.getByRole("button", { name: /^Export \d slides/ }).click());
    await page.getByRole("button", { name: "Close", exact: true }).click();
    return firstSlide(zip);
  };
  await st.select(t.fx.cast);
  const [neutral, slide] = [await st.export(), await carousel()];
  await st.lab("Indoor Cast Fix", true);
  await st.slider("Neutralise light", 100);
  await st.select(t.fx.neon);
  await st.lab("Indoor Cast Fix", false);
  await st.select(t.fx.cast);
  t.equal("switched off from another frame: photo export is neutral", fileHash(await st.export()), fileHash(neutral));
  const again = await carousel();
  t.check("switched off from another frame: carousel export is neutral", again.equals(slide), `first slide chroma ${mean2(slide)} → ${mean2(again)}`);
  await t.shot(page, "labs_end");
}

/** Mean chroma of a JPEG buffer: a cast that was (not) removed. */
const mean2 = (jpeg) => chroma(patch(decode(jpeg), [0, 0, 1, 1])).toFixed(0);

async function firstSlide(zip) {
  const { default: JSZip } = await import("jszip");
  const { readFileSync } = await import("node:fs");
  const z = await JSZip.loadAsync(readFileSync(zip));
  return z.file(Object.keys(z.files).sort()[0]).async("nodebuffer");
}
