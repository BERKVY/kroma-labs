// HDR gain map: kept in graded JPEGs, inside the size budget, honest when it can't be.
import fs from "node:fs";
import { GAIN_SPOT } from "../lib/fixtures.mjs";
import { decode, jpegSegments, luma, mpfSecond, patch } from "../lib/media.mjs";
import path from "node:path";

const LAB = "iPhone HDR Gain Map Preserver";
const xmpOf = (buf) => jpegSegments(buf).filter((s) => s.marker === 0xe1 && s.body.includes("ns.adobe.com/xap")).map((s) => s.body.toString("latin1")).join("");

export default async function gainmap(t) {
  const st = await t.studio();
  await st.import(t.fx.ultraHdr);
  t.check("wizard: gain map will be preserved", await st.page.getByText("HDR gain map will be preserved").isVisible());

  await st.page.getByLabel("Target MB", { exact: true }).fill("0.1");
  const file = await st.export();
  const buf = fs.readFileSync(file);
  const map = mpfSecond(buf);
  t.check("export carries an MPF index with a second JPEG", map?.[0] === 0xff && map[1] === 0xd8, `${map?.length ?? 0} bytes`);
  t.check("primary announces the map (hdrgm + GContainer length)", /hdrgm:Version="1\.0"/.test(xmpOf(buf)) && xmpOf(buf).includes(`Item:Length="${map?.length}"`));
  const meta = map ? xmpOf(map) : "";
  const num = (k) => Number(meta.match(new RegExp(`hdrgm:${k}="([^"]+)"`))?.[1]);
  t.check("map metadata keeps the source's boost (2 stops)", Math.abs(num("GainMapMax") - 2) < 0.05 && num("HDRCapacityMax") === 2, `max ${num("GainMapMax")}, capacity ${num("HDRCapacityMax")}`);
  t.check("ISO 21496-1 block present", map?.includes("urn:iso:std:iso:ts:21496:-1"));
  t.check("map ends the file exactly", map && map.byteOffset + map.length === buf.byteOffset + buf.length);
  t.check("file including the map stays in the 0.1 MB budget", buf.length <= 0.1 * 1024 * 1024, `${buf.length} bytes`);
  if (map) {
    const f = path.join(t.out, "map.jpg");
    fs.writeFileSync(f, map);
    const img = decode(f);
    t.equal("map is half the delivery size", [img.width, img.height], [540, 675]);
    const [x, y, w, h] = GAIN_SPOT;
    t.check("boost sits on the lamp and nowhere else", luma(patch(img, [x + 0.03, y + 0.03, w - 0.06, h - 0.06])) > 245 && luma(patch(img, [0.6, 0.5, 0.3, 0.4])) < 4);
  }
  t.check("summary says HDR GAIN MAP", /HDR GAIN MAP/.test(await st.summary()));
  await t.shot(st.page, "gainmap_summary");

  // WebP can't carry it: say so before and after.
  await st.option("Output format", "WebP");
  t.check("WebP: wizard warns", await st.page.getByText("WebP drops the HDR gain map").isVisible());
  const webp = fs.readFileSync(await st.export());
  const s = await st.summary();
  t.check("WebP: no map, and the summary says so", webp.toString("latin1", 8, 12) === "WEBP" && !/HDR GAIN MAP/.test(s) && /gain map not carried over/.test(s));

  await st.option("Output format", "JPEG");
  await st.lab(LAB, false);
  const plain = fs.readFileSync(await st.export());
  t.check("lab off: plain JPEG without MPF or hdrgm", !mpfSecond(plain) && !plain.includes("hdrgm"));
  t.check("lab off: no gain map line in the wizard", !(await st.page.getByText("gain map").count()));
  await st.page.getByLabel("Target MB", { exact: true }).fill("");
}
