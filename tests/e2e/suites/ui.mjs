// Themes, the 390 px layout and the dialogs on it.
import { lowContrast, overflowX } from "../lib/harness.mjs";
import { Studio } from "../lib/studio.mjs";

export default async function ui(t) {
  // ------------------------------------------------------------- themes --
  const st = await t.studio();
  const { page } = st;
  await st.import(t.fx.photo, t.fx.hlg);
  await st.select(t.fx.hlg);
  await st.family("TikTok");
  await st.profile("TikTok 4K 60fps HDR Master");
  for (const theme of ["dark", "light"]) {
    if (theme === "light") await page.getByRole("button", { name: "Switch to Alabaster Gallery (light)" }).click();
    await page.waitForTimeout(800);
    await page.locator('[aria-label="Export advisor"]').scrollIntoViewIfNeeded();
    await t.shot(page, `theme_${theme}_hdr`);
    const bad = await lowContrast(page, "aside:last-of-type", 3);
    t.check(`${theme}: delivery panel text has ≥3:1 contrast`, !bad.length, bad.slice(0, 5).join(" | "));
    await page.getByRole("button", { name: "Device & Media Hub" }).click();
    await page.getByRole("img", { name: "Scan to open KROMA Drop" }).waitFor();
    await page.waitForTimeout(600);
    await t.shot(page, `theme_${theme}_hub`);
    const hub = await lowContrast(page, "[role=dialog]", 3);
    t.check(`${theme}: Device Hub text has ≥3:1 contrast`, !hub.length, hub.slice(0, 5).join(" | "));
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "KROMA Labs (BETA / WIP)" }).click();
    await page.waitForTimeout(700);
    await t.shot(page, `theme_${theme}_labs`);
    await page.keyboard.press("Escape");
  }

  // The hosted phone page may or may not be deployed: pretend it is not.
  await page.route("https://*.github.io/**", (r) => r.abort());
  await page.getByRole("button", { name: "Device & Media Hub" }).click();
  await page.getByRole("radio", { name: "Anywhere (P2P)" }).click();
  t.check("hub: explains a missing phone page instead of showing a dead QR", await page.getByText("The phone page isn't online yet").waitFor({ timeout: 10000 }).then(() => true, () => false));
  t.noise.splice(0, t.noise.length, ...t.noise.filter((n) => !/github\.io/.test(n))); // we caused those
  await page.getByRole("radio", { name: "Same Wi-Fi" }).click();
  await page.getByRole("img", { name: "Scan to open KROMA Drop" }).waitFor();

  // ------------------------------------------------------------- mobile --
  const phone = await t.page({ mobile: true });
  const m = await new Studio(phone, t.out).open(t.node.url);
  await m.import(t.fx.photo, t.fx.hlg);
  t.equal("mobile: studio has no horizontal overflow", await overflowX(phone), 0);
  const sheet = phone.locator("[data-slot=drawer-content][data-state=open]");
  const deliver = async () => {
    await phone.getByRole("button", { name: "Deliver", exact: true }).click();
    await sheet.waitFor();
    await phone.waitForTimeout(600);
  };
  /** Scroll to a control inside the sheet, as a thumb would, and make sure it is really on screen. */
  const reach = async (what, target) => {
    await target.scrollIntoViewIfNeeded();
    const b = await target.boundingBox();
    t.check(`mobile: ${what} is reachable and fits`, b && b.x >= 0 && b.x + b.width <= 390 && b.y >= 0 && b.y + Math.min(b.height, 44) <= 844, b && `${Math.round(b.x)}…${Math.round(b.x + b.width)} px`);
  };

  await deliver();
  await reach("export advisor", phone.locator('[aria-label="Export advisor"]'));
  await t.shot(phone, "mobile_wizard");
  await reach("encoding tricks", phone.locator('[aria-label="Pro encoding tricks"]'));
  await reach("music story card", phone.getByRole("button", { name: "Export as Story Video" }));
  t.equal("mobile: photo wizard has no horizontal overflow", await overflowX(phone), 0);
  await t.shot(phone, "mobile_story_card");
  await m.export();
  await reach("Send to iPhone button", phone.getByRole("button", { name: "Send to iPhone (QR)" }));
  await phone.getByRole("button", { name: "Send to iPhone (QR)" }).click();
  await reach("send dialog QR", phone.getByRole("img", { name: "Scan to get the file over Wi-Fi" }));
  t.equal("mobile: send dialog has no horizontal overflow", await overflowX(phone), 0);
  await phone.waitForTimeout(500);
  await t.shot(phone, "mobile_send_dialog");
  await phone.getByRole("button", { name: "Close", exact: true }).click();
  await phone.waitForTimeout(600);
  t.equal("mobile: closing the send dialog returns to the open sheet", await sheet.count(), 1);
  await phone.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  await m.select(t.fx.hlg);
  await deliver();
  await m.family("Instagram");
  await m.profile("IG Reels 2K / 1080p 60fps HDR");
  await reach("HDR panel", phone.locator('[aria-label="HDR options"]'));
  await phone.waitForTimeout(500);
  t.equal("mobile: HDR panel has no horizontal overflow", await overflowX(phone), 0);
  await t.shot(phone, "mobile_hdr_panel");
  await phone.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  await phone.getByRole("button", { name: "Import", exact: true }).click();
  await phone.getByRole("img", { name: "Scan to open KROMA Drop" }).waitFor();
  await phone.waitForTimeout(500);
  t.equal("mobile: Device Hub has no horizontal overflow", await overflowX(phone), 0);
  await t.shot(phone, "mobile_hub");
}
