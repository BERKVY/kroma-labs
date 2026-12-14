// Copies the single-threaded ffmpeg.wasm core into /public so video encoding
// runs 100% locally (no CDN fetch, no COOP/COEP headers required).
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "@ffmpeg", "core", "dist");
const dest = join(root, "public", "ffmpeg");

if (!existsSync(src)) {
  console.warn("[kroma] @ffmpeg/core not installed; skipping core copy.");
  process.exit(0);
}
for (const flavor of ["umd", "esm"]) {
  mkdirSync(join(dest, flavor), { recursive: true });
  for (const f of ["ffmpeg-core.js", "ffmpeg-core.wasm"]) {
    cpSync(join(src, flavor, f), join(dest, flavor, f));
  }
}
console.log("[kroma] ffmpeg core copied to public/ffmpeg");
