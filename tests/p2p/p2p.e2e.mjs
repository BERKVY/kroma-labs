// End-to-end check of the phone link with real Chrome and the real PeerJS broker.
//
//   KROMA_DIST_DIR=.next-b PORT=3102 NEXT_PUBLIC_PAGES_URL=http://localhost:3102 node server.mjs
//   node tests/p2p/p2p.e2e.mjs [baseUrl]
//
// Needs a dev server (uses the `__kroma` handle and the QR's data-link attribute),
// internet access and an installed Chrome. NEXT_PUBLIC_PAGES_URL must be the base URL.
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = process.argv[2] ?? "http://localhost:3102";
const MB = 1024 * 1024;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kroma-p2p-"));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const make = (name, bytes) => {
  const data = randomBytes(bytes);
  const file = path.join(dir, name);
  fs.writeFileSync(file, data);
  return { name, file, hash: sha(data), size: bytes };
};

let failed = 0;
const check = (name, ok, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? `  (${extra})` : ""}`);
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
const brokerHits = [];
const studioCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const studio = await studioCtx.newPage();
studio.on("websocket", (w) => brokerHits.push(w.url()));
studio.on("request", (r) => r.url().includes("peerjs.com") && brokerHits.push(r.url()));

const phonePage = async (url, init) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  if (init) await page.addInitScript(init);
  await page.goto(url);
  return page;
};
/** SHA-256 of an imported frame's original file, computed inside the studio tab. */
const importedHash = (name) =>
  studio
    .waitForFunction((n) => window.__kroma.store.get().items.find((i) => i.name === n), name, { timeout: 120000 })
    .then(() =>
      studio.evaluate(async (n) => {
        const f = window.__kroma.store.get().items.find((i) => i.name === n).file;
        const d = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
        return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
      }, name),
    );
const qr = (part) => studio.locator(`[data-link*="${part}"]`).getAttribute("data-link", { timeout: 60000 });

try {
  await studio.goto(BASE);
  await studio.waitForFunction(() => window.__kroma?.store);
  await studio.waitForTimeout(1500);
  check("no broker contact on page load", !brokerHits.some((u) => u.includes("peerjs")), `${brokerHits.length} sockets`);

  // ---------------------------------------------------------------- LAN --
  await studio.evaluate(() => window.__kroma.store.set({ hubOpen: true }));
  const lanLink = await qr("/drop?token=");
  check("hub opens on the LAN QR", /^http:\/\/[\d.]+:\d+\/drop\?token=[a-f0-9]{32}$/.test(lanLink));
  const lanUrl = lanLink.replace(/^http:\/\/[\d.]+:\d+/, BASE);
  const lanFile = make("lan_clip.mp4", 9 * MB + 123);
  const lanPhone = await phonePage(lanUrl);
  await lanPhone.getByText("LINKED", { exact: true }).waitFor();
  check("LAN manifest is linked client-side", /\/api\/bridge\/manifest\?token=/.test(await lanPhone.locator("link[rel=manifest]").getAttribute("href")));
  await lanPhone.locator("input[type=file]").first().setInputFiles(lanFile.file);
  check("LAN drop is byte-identical", (await importedHash(lanFile.name)) === lanFile.hash);
  check("LAN mode never touched the broker", !brokerHits.some((u) => u.includes("peerjs")));

  // ---------------------------------------------------------- P2P upload --
  await studio.getByRole("radio", { name: "Anywhere (P2P)" }).click();
  const dropLink = await qr("/drop/#p=");
  check("P2P secrets live in the fragment only", !new URL(dropLink).search && /^#p=[a-f0-9]{32}&k=[a-f0-9]{32}$/.test(new URL(dropLink).hash));

  const wrong = dropLink.replace(/k=[a-f0-9]{32}/, `k=${"0".repeat(32)}`);
  const stranger = await phonePage(wrong);
  await stranger.getByText("EXPIRED").waitFor({ timeout: 40000 });
  check("wrong key is rejected", (await studio.getByText("WAITING FOR PHONE").count()) === 1);
  await stranger.context().close();

  // Flip one byte once, and cut the channel once: the transfer must heal itself.
  const sabotage = () => {
    const send = RTCDataChannel.prototype.send;
    let frames = 0;
    window.__sab = { corrupt: -1, cut: -1 };
    RTCDataChannel.prototype.send = function (d) {
      if (typeof d !== "string") {
        frames++;
        if (frames === window.__sab.corrupt) {
          d = d.slice();
          d[0] ^= 1;
        }
        if (frames === window.__sab.cut) {
          window.__sab.cutAt = frames;
          this.close();
          return;
        }
      }
      return send.call(this, d);
    };
  };
  const phone = await phonePage(dropLink, sabotage);
  await phone.getByText(/^LINKED/).waitFor({ timeout: 40000 });
  await studio.getByText(/PAIRED/).waitFor();
  const big = make("p2p_big.mov", 64 * MB + 4321);
  let t0 = Date.now();
  await phone.locator("input[type=file]").first().setInputFiles(big.file);
  await phone.getByText("SHA-256 VERIFIED ON THE DESKTOP").waitFor({ timeout: 180000 });
  const secs = (Date.now() - t0) / 1000;
  check("P2P upload, 64 MB, byte-identical", (await importedHash(big.name)) === big.hash, `${secs.toFixed(1)} s, ${(64 / secs).toFixed(0)} MB/s`);

  await phone.evaluate(() => (window.__sab.cut = window.__sab.corrupt = -1));
  const resumed = make("p2p_resume.mov", 24 * MB + 7);
  // Frames are 64 KB: cut ~12 MB into the next file.
  await phone.evaluate((n) => (window.__sab.cut = n), Math.ceil(big.size / 65536) + 64 + 190);
  await phone.locator("input[type=file]").first().setInputFiles(resumed.file);
  await phone.waitForFunction(() => document.body.innerText.split("SHA-256 VERIFIED").length === 3, null, { timeout: 180000 });
  const cutAt = await phone.evaluate(() => window.__sab.cutAt ?? null);
  check("dropped link resumes, byte-identical", cutAt !== null && (await importedHash(resumed.name)) === resumed.hash, `cut at frame ${cutAt}`);

  const evil = make("evil.exe", 2048);
  await phone.locator("input[type=file]").nth(1).setInputFiles(evil.file);
  await phone.getByText("File type not allowed").waitFor({ timeout: 20000 });
  check("extension allow-list enforced by the host", true);
  await phone.context().close();

  const damaged = make("p2p_damaged.mov", 3 * MB);
  const phone2 = await phonePage(dropLink, sabotage);
  await phone2.getByText(/^LINKED/).waitFor({ timeout: 40000 });
  await phone2.evaluate(() => (window.__sab.corrupt = 5));
  await phone2.locator("input[type=file]").first().setInputFiles(damaged.file);
  await phone2.getByText("SHA-256 VERIFIED ON THE DESKTOP").waitFor({ timeout: 60000 });
  check("corrupted frame → discarded, resent, byte-identical", (await importedHash(damaged.name)) === damaged.hash);

  await studio.getByRole("button", { name: "New session" }).click();
  await phone2.getByText("EXPIRED").waitFor({ timeout: 60000 });
  check("New session disconnects old phones", true);
  await phone2.context().close();

  // Back to LAN leaves the broker.
  await studio.getByRole("radio", { name: "Same Wi-Fi" }).click();
  await qr("/drop?token=");

  // ------------------------------------------------------- desktop → phone --
  const shareResult = (size) =>
    studio.evaluate(async (bytes) => {
      const c = document.createElement("canvas");
      c.width = 1080;
      c.height = 1350;
      const g = c.getContext("2d");
      const grad = g.createLinearGradient(0, 0, 1080, 1350);
      grad.addColorStop(0, "#f59e0b");
      grad.addColorStop(1, "#1e3a8a");
      g.fillStyle = grad;
      g.fillRect(0, 0, 1080, 1350);
      let blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.95));
      if (bytes) {
        // JPEG decoders ignore data after EOI: a real picture of any size.
        const pad = new Uint8Array(bytes);
        for (let i = 0; i < bytes; i += 65536) crypto.getRandomValues(pad.subarray(i, Math.min(bytes, i + 65536)));
        blob = new Blob([blob, pad], { type: "image/jpeg" });
      }
      const s = window.__kroma.store;
      s.set({
        hubOpen: false,
        sendToPhone: {
          id: String(Math.random()), itemId: "x", kind: "image", url: URL.createObjectURL(blob), blob, fileName: "DSC_0042_KROMA_IG45.jpg",
          bytes: blob.size, originalBytes: blob.size, width: 1080, height: 1350, format: "jpeg", quality: 92, ssim: 0.99, steps: [], encoder: "",
          resample: "", platformId: "ig-portrait", maxBytes: 0, overBudget: false, gpsStripped: true, elapsedMs: 1, mode: "", notes: [],
        },
      });
      const d = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
      return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
    }, size);
  const savedHash = (page) =>
    page.evaluate(async () => {
      const a = document.querySelector("a[download]");
      const d = await crypto.subtle.digest("SHA-256", await (await fetch(a.href)).arrayBuffer());
      return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
    });

  const h1 = await shareResult(0);
  const lanGet = await qr("/get?s=");
  const lg = await phonePage(lanGet); // the real LAN address: an insecure context, like on the phone
  await lg.getByText("Touch and hold the picture").waitFor({ timeout: 30000 });
  check("LAN get: plain HTTP shows long-press help, no share button", (await lg.getByRole("button", { name: "Save to Photos" }).count()) === 0);
  const href = await lg.locator("a[download]").evaluate((a) => a.href); // no crypto.subtle on plain HTTP
  check("LAN get is byte-identical", sha(Buffer.from(await (await fetch(href)).arrayBuffer())) === h1);

  await studio.getByRole("radio", { name: "One-tap (P2P)" }).click();
  const shareLink = await qr("/get/#p=");
  check("switching to P2P revokes the LAN link", (await lg.evaluate(async () => (await fetch(`/api/bridge/share/${new URLSearchParams(location.search).get("s")}`)).status)) === 404);
  await lg.context().close();

  // The key of a /get link must not open the upload direction.
  const asDrop = await phonePage(shareLink.replace("/get/", "/drop/").replace(/&f=.*/, ""));
  await asDrop.getByText(/^LINKED/).waitFor({ timeout: 40000 });
  await asDrop.locator("input[type=file]").first().setInputFiles(make("sneaky.jpg", 1000).file);
  await asDrop.getByText(/busy|no longer valid/).waitFor({ timeout: 20000 });
  check("a /get key can't upload", !(await studio.evaluate(() => window.__kroma.store.get().items.some((i) => i.name === "sneaky.jpg"))));
  await asDrop.context().close();
  await studio.getByRole("button", { name: "Close" }).click();

  const h2 = await shareResult(60 * MB);
  await studio.getByRole("radio", { name: "One-tap (P2P)" }).click();
  const bigShare = await qr("/get/#p=");
  t0 = Date.now();
  const pg = await phonePage(bigShare);
  await pg.getByText("SHA-256 VERIFIED").waitFor({ timeout: 180000 });
  check("P2P get, 60 MB, byte-identical", (await savedHash(pg)) === h2, `${((Date.now() - t0) / 1000).toFixed(1)} s incl. pairing`);
  await studio.getByText("DELIVERED", { exact: true }).waitFor();
  check("desktop shows delivery", true);
  // Headless Chrome on Windows has no share sheet: fake the API and check the hand-off.
  const faked = await phonePage(bigShare, () => {
    navigator.canShare = (d) => d.files?.length === 1;
    navigator.share = async (d) => void (window.__shared = { name: d.files[0].name, type: d.files[0].type, size: d.files[0].size, active: navigator.userActivation.isActive });
  });
  await faked.getByRole("button", { name: "Save to Photos" }).click({ timeout: 120000 });
  const shared = await faked.evaluate(() => window.__shared);
  check("Save to Photos calls share() with the file, inside the tap", shared?.active && shared.type === "image/jpeg" && shared.size > 60 * MB, JSON.stringify(shared));
  await studio.getByRole("button", { name: "Close" }).click();
  const late = await phonePage(bigShare);
  await late.getByText(/isn't online|no longer/).waitFor({ timeout: 60000 });
  check("closing the dialog kills the link", true);
} catch (e) {
  failed++;
  console.error("ABORTED:", e);
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: path.join(dir, `abort_${i}.png`) }).catch(() => {});
  console.error("screenshots in", dir);
} finally {
  await browser.close();
  if (!failed) fs.rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
