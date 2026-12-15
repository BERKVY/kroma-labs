// The GitHub Pages flavour: sub-path, no headers, no API.
import { probe } from "../lib/media.mjs";
import { Studio } from "../lib/studio.mjs";

export default async function pages(t) {
  const { url, requests } = t.pages;
  const page = await t.page({ permissions: ["clipboard-read", "clipboard-write"] });
  let loads = 0;
  page.on("domcontentloaded", () => loads++);
  const st = await new Studio(page, t.out).open(url);

  t.check("becomes cross-origin isolated without server headers", await page.waitForFunction(() => crossOriginIsolated, null, { timeout: 20000 }).then(() => true, () => false));
  await page.waitForTimeout(4000);
  t.equal("exactly one service-worker reload, no loop", [loads, await page.evaluate(() => sessionStorage.length)], [2, 0]);

  await st.import(t.fx.hlgShort, t.fx.photo);
  await st.family("Instagram");
  await st.profile("IG Reels 2K / 1080p 60fps HDR");
  await st.option("HDR resolution", "1080p");
  const p = probe(await st.export());
  t.equal("HDR export works here", [p.video.codec_tag_string, p.video.profile, p.video.pix_fmt, p.video.color_transfer, p.video.width, p.video.height], ["hvc1", "Main 10", "yuv420p10le", "arib-std-b67", 1080, 1920]);
  await st.select(t.fx.photo);
  await st.export();

  await page.getByRole("button", { name: "Device & Media Hub" }).click();
  const qr = page.getByRole("img", { name: "Scan to open KROMA Drop (P2P)" });
  const paired = await qr.waitFor({ timeout: 30000 }).then(() => true, () => false);
  t.check("hub goes straight to P2P (needs internet for the broker)", paired);
  if (paired) {
    await page.getByRole("button", { name: "Copy link" }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    t.check("P2P link stays below the sub-path, secrets in the fragment", link.startsWith(`${url}drop/#p=`) && !new URL(link).search, link.replace(/#.*/, "#…"));
    await t.shot(page, "pages_hub_p2p");
    const phone = await t.page({ mobile: true });
    await phone.goto(link);
    t.check("phone page pairs over WebRTC", await phone.getByText(/^LINKED/).waitFor({ timeout: 30000 }).then(() => true, () => false));
    await phone.locator("input[type=file]").first().setInputFiles(t.fx.second);
    t.check("phone upload arrives, SHA-256 verified", await phone.getByText("SHA-256 VERIFIED ON THE DESKTOP").waitFor({ timeout: 30000 }).then(() => true, () => false));
  }
  await page.keyboard.press("Escape");

  // Coming back with a saved workspace must not lose isolation or loop.
  await page.waitForTimeout(1500);
  loads = 0;
  await page.reload();
  await page.locator("button[aria-current=true]").waitFor({ timeout: 30000 });
  t.equal("second visit: isolated at once, workspace restored", [await page.evaluate(() => crossOriginIsolated), loads], [true, 1]);

  for (const [path, text] of [["drop/", "Scan the QR code in KROMA"], ["get/", "Open KROMA // LABS on your computer"]]) {
    const phone = await t.page({ mobile: true });
    const r = await phone.goto(url + path);
    t.check(`/${path} loads directly`, r.status() === 200 && (await phone.getByText(text).waitFor({ timeout: 10000 }).then(() => true, () => false)));
  }
  const bad = requests.filter((r) => r.status >= 400).map((r) => r.path);
  t.check("every asset resolves below /kroma-labs", !bad.length, [...new Set(bad)].join(", "));
  t.check("no /api request anywhere", !requests.some((r) => r.path.includes("/api/")));
}
