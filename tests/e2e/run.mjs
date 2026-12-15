#!/usr/bin/env node
/**
 * KROMA // LABS end-to-end suite: production builds, installed Chrome, real downloads.
 *
 *   npm run test:e2e                       everything (builds only when sources changed)
 *   npm run test:e2e -- --only=hdr,labs    some suites (see suites/)
 *   --build    rebuild both flavours first     --headed   watch it
 *
 * Needs Google Chrome plus native ffmpeg / ffprobe (with libx265) on PATH, and
 * internet for the one P2P pairing check. Fixtures are generated into a temp
 * folder; E2E_SHOTS keeps the screenshots, E2E_STATIC_DIR tests an existing export.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { makeFixtures } from "./lib/fixtures.mjs";
import { Suite } from "./lib/harness.mjs";
import { startNodeServer, startPages } from "./lib/servers.mjs";

const SUITES = ["photo", "gainmap", "labs", "tricks", "hdr", "story", "phone", "pages", "ui"];
const arg = (n) => process.argv.find((a) => a === `--${n}` || a.startsWith(`--${n}=`));
const only = arg("only")?.split("=")[1].split(",");
const picked = SUITES.filter((s) => !only || only.includes(s));
const build = !!arg("build");
const t0 = Date.now();
const secs = (t) => `${((Date.now() - t) / 1000).toFixed(0)} s`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kroma-e2e-"));
const out = path.join(dir, "out");
const shots = process.env.E2E_SHOTS ?? path.join(dir, "shots");
for (const d of [out, shots]) fs.mkdirSync(d, { recursive: true });

const suites = [];
let node, pages, browser;
try {
  console.log("Preparing");
  const fx = makeFixtures(dir);
  node = await startNodeServer({ port: Number(process.env.E2E_PORT ?? 3105), build });
  if (picked.includes("pages")) pages = await startPages({ port: Number(process.env.E2E_PAGES_PORT ?? 3106), build });
  browser = await chromium.launch({ channel: "chrome", headless: !arg("headed") });
  console.log(`  ready in ${secs(t0)} · Chrome ${browser.version()}`);

  for (const name of picked) {
    const t = Date.now();
    console.log(`\n${name}`);
    const { default: run } = await import(`./suites/${name}.mjs`);
    const suite = new Suite(name, { browser, node, pages, fx, out, shots });
    suites.push(suite);
    try {
      await run(suite);
    } catch (err) {
      suite.check("suite ran to the end", false, err.stack?.split("\n").slice(0, 6).join(" ⏎ ") ?? err);
      for (const [i, c] of suite.contexts.entries()) for (const p of c.pages()) await suite.shot(p, `FAILED_${name}_${i}`).catch(() => 0);
    }
    await suite.finish();
    console.log(`  ${secs(t)}`);
  }
} finally {
  await browser?.close();
  node?.stop();
  pages?.stop();
}

const all = suites.flatMap((s) => s.results.map((r) => ({ ...r, suite: s.name })));
const failed = all.filter((r) => !r.ok);
console.log(`\n${"─".repeat(60)}\n${all.length - failed.length} passed, ${failed.length} failed in ${secs(t0)}`);
for (const r of failed) console.log(`FAIL  ${r.suite}: ${r.what}${r.detail ? `\n      ${r.detail}` : ""}`);
if (failed.length) console.log(`\nFiles and screenshots: ${dir}`);
else fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
