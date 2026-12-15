// Copies the ffmpeg.wasm cores into /public so video encoding runs 100%
// locally (no CDN fetch):
//   public/ffmpeg/umd  single-threaded core, works everywhere
//   public/ffmpeg/mt   pthreads core (needs cross-origin isolation): 10-bit HEVC
// UMD only: webpack emits a classic worker, which can importScripts() a core
// but not import() one (the ESM copies were 32 MB nobody could load).
// The MT core ships with a fixed 1 GB heap, too small for 4K 10-bit, so its
// memory limits are patched to ~2 GB on the way.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDist = (name) => join(root, "node_modules", "@ffmpeg", name, "dist");
const dest = join(root, "public", "ffmpeg");

const OLD_PAGES = 16384; // 1 GB
const NEW_PAGES = 32512; // 1.98 GB — stays below 2^31, where signed pointers would break
const PAGE = 65536;

const leb = (n) => [(n & 0x7f) | 0x80, ((n >> 7) & 0x7f) | 0x80, n >> 14];

/** Overwrite the imported memory's min/max pages in place; null = unexpected shape. */
function patchWasm(wasm) {
  const b = Buffer.from(wasm);
  let p = 8;
  const u32 = () => {
    let v = 0;
    for (let shift = 0; ; shift += 7) {
      const c = b[p++];
      v |= (c & 0x7f) << shift;
      if (!(c & 0x80)) return v >>> 0;
    }
  };
  while (p < b.length) {
    const id = b[p++];
    const size = u32();
    if (id !== 2) {
      p += size;
      continue;
    }
    for (let n = u32(); n > 0; n--) {
      for (let s = 0; s < 2; s++) {
        const len = u32(); // module, then field name
        p += len;
      }
      const kind = b[p++];
      if (kind === 0) u32(); // function: type index
      else if (kind === 1) {
        p++; // table: element type + limits
        if (u32() & 1) u32();
        u32();
      } else if (kind === 3) p += 2; // global: type + mutability
      else if (kind === 2) {
        const old = Buffer.from(leb(OLD_PAGES));
        const flags = b[p++];
        // shared memory with a maximum, both 3-byte LEBs equal to the known 1 GB
        if (flags !== 3 || !b.subarray(p, p + 3).equals(old) || !b.subarray(p + 3, p + 6).equals(old)) return null;
        b.set([...leb(NEW_PAGES), ...leb(NEW_PAGES)], p);
        return b;
      } else return null;
    }
    return null;
  }
  return null;
}

/** Same change on the JS side, where the WebAssembly.Memory is created. */
function patchJs(js) {
  const before = `INITIAL_MEMORY"]||${OLD_PAGES * PAGE}`;
  return js.split(before).length === 2 ? js.replace(before, `INITIAL_MEMORY"]||${NEW_PAGES * PAGE}`) : null;
}

if (existsSync(pkgDist("core"))) {
  mkdirSync(join(dest, "umd"), { recursive: true });
  for (const f of ["ffmpeg-core.js", "ffmpeg-core.wasm"]) cpSync(join(pkgDist("core"), "umd", f), join(dest, "umd", f));
  rmSync(join(dest, "esm"), { recursive: true, force: true }); // left by ≤1.2.0
  console.log("[kroma] ffmpeg core copied to public/ffmpeg");
} else {
  console.warn("[kroma] @ffmpeg/core not installed; skipping core copy.");
}

const mt = join(pkgDist("core-mt"), "umd");
if (existsSync(mt)) {
  const out = join(dest, "mt");
  mkdirSync(out, { recursive: true });
  const wasm = readFileSync(join(mt, "ffmpeg-core.wasm"));
  const js = readFileSync(join(mt, "ffmpeg-core.js"), "utf8");
  const wasm2 = patchWasm(wasm);
  const js2 = patchJs(js);
  const ok = wasm2 && js2; // both or neither: a mismatch would fail to link
  writeFileSync(join(out, "ffmpeg-core.wasm"), ok ? wasm2 : wasm);
  writeFileSync(join(out, "ffmpeg-core.js"), ok ? js2 : js);
  cpSync(join(mt, "ffmpeg-core.worker.js"), join(out, "ffmpeg-core.worker.js"));
  if (ok) console.log("[kroma] multi-threaded ffmpeg core copied to public/ffmpeg/mt (2 GB heap)");
  else console.warn("[kroma] core-mt has an unexpected memory layout; copied unpatched (1 GB heap: 4K HDR may run out of memory).");
} else {
  console.warn("[kroma] @ffmpeg/core-mt not installed; HDR / HEVC export will be unavailable.");
}
