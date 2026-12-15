// Same-Wi-Fi hand-off in both directions, over the real LAN address.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QRCodeSVG } from "qrcode.react";
import { overflowX } from "../lib/harness.mjs";
import { fileHash, sha256 } from "../lib/media.mjs";

/** Does the picture on screen encode `url`? Same encoder, same settings → same modules. */
const qrPath = (svg) => svg.match(/<path[^>]* d="([^"]+)"/g)?.pop();
const encodes = async (svg, url) =>
  qrPath(await svg.evaluate((e) => e.outerHTML)) === qrPath(renderToStaticMarkup(createElement(QRCodeSVG, { value: url, size: 512, level: "M", marginSize: 0, bgColor: "#FFFFFF", fgColor: "#09090B" })));

export default async function phone(t) {
  const st = await t.studio(undefined, { permissions: ["clipboard-read", "clipboard-write"] });
  const { page } = st;
  const copied = async () => {
    await page.getByRole("button", { name: "Copy link" }).click();
    return page.evaluate(() => navigator.clipboard.readText());
  };

  // -------------------------------------------------- phone → computer --
  await page.getByRole("button", { name: "Device & Media Hub" }).click();
  const plate = page.getByRole("img", { name: "Scan to open KROMA Drop" });
  await plate.waitFor();
  const drop = await copied();
  t.check("hub: LAN link with session token", /^http:\/\/(\d+\.){3}\d+:\d+\/drop\?token=[a-f0-9]{32}$/.test(drop), drop.replace(/token=.*/, "token=…"));
  t.check("hub: the QR code is that link", await encodes(plate, drop));
  const up = await t.page({ mobile: true });
  await up.goto(drop);
  await up.getByText("LINKED").waitFor();
  await up.locator("input[type=file]").first().setInputFiles([t.fx.photo, t.fx.sdr30]);
  await up.getByText(/2\/2 SENT/).waitFor({ timeout: 60000 });
  await t.shot(up, "phone_drop");
  t.equal("/drop: no horizontal overflow at 390 px", await overflowX(up), 0);
  await page.keyboard.press("Escape");
  await page.locator('button[aria-label="Open sdr30.mp4"]:enabled').waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500); // auto-save
  const stored = await page.evaluate(async () => {
    const db = await new Promise((ok, no) => Object.assign(indexedDB.open("kroma-labs"), { onsuccess: (e) => ok(e.target.result), onerror: no }));
    const files = await new Promise((ok) => (db.transaction("workspace").objectStore("workspace").getAll().onsuccess = (e) => ok(e.target.result.filter((v) => v instanceof File))));
    db.close();
    const hex = async (f) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", await f.arrayBuffer()))].map((b) => b.toString(16).padStart(2, "0")).join("");
    return Object.fromEntries((await Promise.all(files.map(async (f) => [f.name, await hex(f)]))).sort()) /* database order is random */;
  });
  t.equal("/drop: originals arrive byte-identical", stored, { "plain.jpg": fileHash(t.fx.photo), "sdr30.mp4": fileHash(t.fx.sdr30) });

  // -------------------------------------------------- computer → phone --
  const send = page.getByRole("button", { name: "Send to iPhone (QR)" });
  const open = async () => {
    await send.click();
    const qr = page.getByRole("img", { name: "Scan to get the file over Wi-Fi" });
    await qr.waitFor();
    return qr;
  };
  for (const [kind, file] of [["photo", t.fx.photo], ["video", t.fx.sdr30]]) {
    await st.select(file);
    const exported = await st.export();
    const qr = await open();
    const url = await copied();
    t.check(`send ${kind}: LAN link, no session token in it`, /^http:\/\/(\d+\.){3}\d+:\d+\/get\?s=[a-f0-9]{32}$/.test(url), url.replace(/s=.*/, "s=…"));
    t.check(`send ${kind}: the QR code is that link`, await encodes(qr, url));
    await t.shot(page, `send_${kind}`);

    const get = await t.page({ mobile: true, expect: [/404 .*\/api\/bridge\/share\//, /Failed to load resource.*404.*\/api\/bridge\/share\//] });
    await get.goto(url);
    const link = get.locator("a[download]");
    await link.waitFor();
    const [dl] = await Promise.all([get.waitForEvent("download"), link.click()]);
    const saved = path.join(t.out, `phone_${kind}`);
    await dl.saveAs(saved);
    t.check(`get ${kind}: downloads the export byte for byte`, fileHash(saved) === fileHash(exported), dl.suggestedFilename());
    t.equal(`get ${kind}: keeps the file name`, dl.suggestedFilename(), path.basename(exported).replace(/^\d+_/, ""));
    t.check(`get ${kind}: media shows on the phone`, await get.waitForFunction((k) => (k === "photo" ? document.querySelector("img[alt]")?.naturalWidth > 0 : document.querySelector("video")?.videoWidth > 0), kind, { timeout: 15000 }).then(() => true, () => false));
    t.equal(`get ${kind}: no horizontal overflow at 390 px`, await overflowX(get), 0);
    await t.shot(get, `phone_get_${kind}`);
    const api = url.replace("/get?s=", "/api/bridge/share/") + "/file";
    if (kind === "video") {
      const part = await fetch(api, { headers: { range: "bytes=100-199" } });
      const want = fs.readFileSync(exported).subarray(100, 200);
      t.check("get video: byte ranges (iOS needs them)", part.status === 206 && sha256(Buffer.from(await part.arrayBuffer())) === sha256(want), part.headers.get("content-range"));
    }

    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    t.equal(`send ${kind}: closing the dialog kills the link`, (await fetch(api)).status, 404);
    await get.reload();
    t.check(`get ${kind}: the phone says why`, await get.getByText(/no longer shared/).waitFor({ timeout: 10000 }).then(() => true, () => false));
  }

  // The link promises to live "while this dialog is open": closing the tab ends it too.
  await open();
  const last = (await copied()).replace("/get?s=", "/api/bridge/share/");
  await page.close({ runBeforeUnload: true });
  await new Promise((r) => setTimeout(r, 1500));
  t.equal("closing the studio tab kills the link", (await fetch(last)).status, 404);

  // Desktop-only endpoints stay closed to the network.
  const lan = new URL(last).origin;
  const codes = await Promise.all(["/api/bridge/info", "/api/bridge/events"].map((p) => fetch(lan + p).then((r) => (r.body?.cancel(), r.status))));
  t.equal("desktop endpoints refuse LAN peers", codes, [403, 403]);
}
