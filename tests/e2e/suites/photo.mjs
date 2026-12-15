// The everyday paths that existed before this release.
import fs from "node:fs";
import JSZip from "jszip";
import { decode, fileHash, jpegSegments, mad, patch, sha256 } from "../lib/media.mjs";

const unzip = async (file) => {
  const z = await JSZip.loadAsync(fs.readFileSync(file));
  return Promise.all(Object.keys(z.files).sort().map(async (name) => ({ name, data: await z.file(name).async("nodebuffer") })));
};

export default async function photo(t) {
  const st = await t.studio();
  const { page } = st;
  await st.import(t.fx.photo, t.fx.second, t.fx.wide);

  // ------------------------------------------------------------ IG 4:5 --
  t.check("IG 4:5 is the default surface", /1080×1350 · ≤2\.2 MB/.test(await st.spec("PHOTO")), await st.spec("PHOTO"));
  const feed = await st.export();
  const img = decode(feed);
  t.equal("IG 4:5: 1080×1350", [img.width, img.height], [1080, 1350]);
  t.check("IG 4:5: JPEG under 2.2 MB", jpegSegments(fs.readFileSync(feed)).length > 3 && fs.statSync(feed).size < 2.2 * 1024 * 1024, fs.statSync(feed).size);
  const src = decode(t.fx.photo);
  const areas = [[0.05, 0.05, 0.2, 0.2], [0.75, 0.75, 0.2, 0.2], [0.4, 0.4, 0.2, 0.2]];
  t.check("IG 4:5: neutral grade keeps the colours", areas.every((r) => patch(src, r).every((v, i) => Math.abs(v - patch(img, r)[i]) < 2)));

  // -------------------------------------------------------- X, lossless --
  await st.family("X");
  await page.getByRole("switch", { name: "Lossless PNG Alpha Bypass" }).click();
  const png = await st.export();
  const head = fs.readFileSync(png);
  t.check("X bypass: a real RGBA PNG under 5 MB", head.readUInt32BE(0) === 0x89504e47 && head[25] === 6 && head.length < 5 * 1024 * 1024, `${head.length} bytes`);
  const rgba = decode(png, { pixFmt: "rgba" });
  let soft = 0;
  for (let i = 3; i < rgba.data.length; i += 4) if (rgba.data[i] !== 255) soft++;
  t.equal("X bypass: exactly one pixel at 254/255", [soft, rgba.data[3]], [1, 254]);
  t.check("X bypass: 2048 px rule, never upscaled", Math.max(rgba.width, rgba.height) <= 2048, `${rgba.width}×${rgba.height}`);
  await page.getByRole("switch", { name: "Lossless PNG Alpha Bypass" }).click();
  await st.family("Instagram");
  await st.surface("IG Feed 4:5");

  // ---------------------------------------------------- batch, carousel --
  const files = await unzip(await st.download(() => page.getByRole("button", { name: "Export all .zip" }).click()));
  t.equal("batch .zip holds every frame", files.map((f) => f.name), ["plain_KROMA_45.jpg", "second_KROMA_45.jpg", "wide_KROMA_45.jpg"]);
  t.check("batch: same bytes as the single export", sha256(files[0].data) === fileHash(feed));

  await st.select(t.fx.wide);
  await page.getByRole("button", { name: "Seamless carousel splitter" }).click();
  const slides = await unzip(await st.download(() => page.getByRole("button", { name: "Export 3 slides (.zip)" }).click()));
  const parts = slides.map((s) => decode(s.data));
  t.equal("carousel: 3 slides of 1080×1350", parts.map((p) => `${p.width}×${p.height}`), ["1080×1350", "1080×1350", "1080×1350"]);
  const wide = decode(t.fx.wide);
  const strip = (image, x, w) => patch(image, [x / image.width, 0.1, w / image.width, 0.8]);
  const seam = [0, 1].map((i) => Math.abs(strip(parts[i + 1], 0, 4)[0] - strip(parts[i], 1076, 4)[0]));
  t.check("carousel: no gap or overlap at the seams", seam.every((d) => d < 1.5) && Math.abs(strip(parts[1], 0, 4)[0] - strip(wide, 1080, 4)[0]) < 1.5, seam.map((d) => d.toFixed(2)).join("/"));
  await page.getByRole("button", { name: "Close", exact: true }).click();

  // ----------------------------------------------------------- recovery --
  await st.select(t.fx.photo);
  await page.getByRole("tab", { name: "Light" }).click();
  await st.slider("Contrast", 40);
  await page.getByLabel("File name", { exact: true }).fill("mine");
  const graded = await st.export();
  t.check("grade reaches the export", mad(decode(graded), img) > 2);
  await page.waitForTimeout(1500); // auto-save is debounced by 700 ms
  await page.reload();
  await page.locator('button[aria-current=true][aria-label="Open plain.jpg"]').waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "Open wide.jpg" }).waitFor({ timeout: 10000 }).catch(() => 0);
  t.equal("reload: every frame is back", await page.getByRole("button", { name: /^Open .*\.jpg$/ }).count(), 3);
  t.equal("reload: delivery settings are back", await page.getByLabel("File name", { exact: true }).inputValue(), "mine");
  t.equal("reload: same grade, same bytes", fileHash(await st.export()), fileHash(graded));
}

