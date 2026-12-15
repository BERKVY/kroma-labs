// Test context handed to every suite: checks, guarded browser pages, screenshots.
import path from "node:path";
import { Studio } from "./studio.mjs";

/**
 * Noise that is expected and harmless. Everything else that reaches the console
 * as an error, throws, or fails on the network fails the suite.
 */
const ALLOWED = [
  { kind: "request", test: /^blob:.*ERR_(ABORTED|REQUEST_RANGE_NOT_SATISFIABLE)/, why: "a <video>/<a download> on a blob URL stops reading early" },
  { kind: "request", test: /\/api\/bridge\/(events|info|share\/\w+\/file\S*) .*ERR_ABORTED/, why: "SSE stream, unread probe body or media request closed together with its page" },
  { kind: "console", test: /Cross-Origin-Opener-Policy header has been ignored.*@ http:\/\/(\d+\.){3}\d+:/, why: "Chrome's note that plain-HTTP LAN pages can't be isolated; the phone pages don't need it" },
];

export class Suite {
  constructor(name, env) {
    Object.assign(this, env);
    this.name = name;
    this.results = [];
    this.noise = [];
    this.contexts = [];
  }

  check(what, ok, detail = "") {
    this.results.push({ what, ok: !!ok, detail: String(detail) });
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${what}${detail !== "" ? `  (${detail})` : ""}`);
    return !!ok;
  }
  /** Same, for `actual === expected` with both values in the report. */
  equal(what, actual, expected) {
    const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
    return this.check(what, a === e, a === e ? a : `got ${a}, expected ${e}`);
  }
  near(what, actual, expected, tolerance) {
    return this.check(what, Math.abs(actual - expected) <= tolerance, `${+actual.toFixed(2)} vs ${expected} ±${tolerance}`);
  }

  /** New isolated browser context whose pages are watched. `expect` = extra errors this page is meant to cause. */
  async page({ mobile = false, expect = [], ...options } = {}) {
    const ctx = await this.browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      ...(mobile && { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }),
      ...options,
    });
    this.contexts.push(ctx);
    const note = (kind, text) => {
      if (ALLOWED.some((a) => a.kind === kind && a.test.test(text)) || expect.some((r) => r.test(text))) return;
      this.noise.push(`${kind}: ${text}`);
    };
    ctx.on("console", (m) => m.type() === "error" && note("console", `${m.text()} @ ${m.location().url}`));
    ctx.on("weberror", (e) => note("pageerror", e.error().stack ?? String(e.error())));
    ctx.on("requestfailed", (r) => note("request", `${r.url()} ${r.failure()?.errorText}`));
    ctx.on("response", (r) => r.status() >= 400 && note("http", `${r.status()} ${r.url()}`));
    return ctx.newPage();
  }
  async studio(url = this.node.url, options) {
    return new Studio(await this.page(options), this.out).open(url);
  }
  async shot(page, name, options) {
    const file = path.join(this.shots, `${name}.png`);
    await page.screenshot({ path: file, ...options });
    return file;
  }

  async finish() {
    this.check("no console errors, page errors or failed requests", !this.noise.length, [...new Set(this.noise)].slice(0, 6).join(" | "));
    for (const c of this.contexts) await c.close().catch(() => 0);
  }
}

/** Widest horizontal overflow inside the page (0 = none), ignoring deliberate scrollers and clipped boxes. */
export const overflowX = (page, root = "body") =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const limit = document.documentElement.clientWidth;
    let worst = document.documentElement.scrollWidth - limit;
    for (const n of el.querySelectorAll("*")) {
      const r = n.getBoundingClientRect();
      if (!r.width || !r.height || r.right <= limit + 1) continue;
      let clipped = false;
      for (let p = n.parentElement; p; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible" && p.getBoundingClientRect().right <= limit + 1) clipped = true;
      if (!clipped) worst = Math.max(worst, r.right - limit);
    }
    return Math.round(worst);
  }, root);

/** Text below `min`:1 contrast inside `root`, as "ratio text" strings (alpha and oklch resolved). */
export const lowContrast = (page, root, min) =>
  page.evaluate(
    ([sel, min]) => {
      const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const rgba = (css) => {
        c.clearRect(0, 0, 1, 1);
        c.fillStyle = css;
        c.fillRect(0, 0, 1, 1);
        const d = c.getImageData(0, 0, 1, 1).data;
        return [d[0], d[1], d[2], d[3] / 255];
      };
      const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
      const lum = (p) => p.slice(0, 3).reduce((s, v, i) => s + [0.2126, 0.7152, 0.0722][i] * ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), 0);
      const bad = [];
      for (const n of document.querySelector(sel).querySelectorAll("*")) {
        const text = [...n.childNodes].filter((x) => x.nodeType === 3).map((x) => x.data.trim()).join(" ").trim();
        if (!text || !n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
        const chain = [];
        let opacity = 1, skip = false;
        for (let p = n; p; p = p.parentElement) {
          const s = getComputedStyle(p);
          chain.push(rgba(s.backgroundColor));
          opacity *= Number(s.opacity);
          if (s.backgroundImage !== "none" || p.matches(":disabled,[data-disabled],label:has(:disabled)")) skip = true;
        }
        if (skip) continue;
        const bg = chain.reverse().reduce((u, t) => over(t, u), [255, 255, 255, 1]);
        const fg = rgba(getComputedStyle(n).color);
        fg[3] *= opacity;
        const [a, b] = [lum(over(fg, bg)), lum(bg)].sort((x, y) => y - x);
        const ratio = (a + 0.05) / (b + 0.05);
        if (ratio < min) bad.push(`${ratio.toFixed(2)} ${text.slice(0, 40)}`);
      }
      return bad;
    },
    [root, min],
  );
