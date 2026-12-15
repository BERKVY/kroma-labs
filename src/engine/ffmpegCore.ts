/**
 * ffmpeg.wasm lifecycle, shared by the video and story encoders.
 *
 * Multi-threaded core (public/ffmpeg/mt) when the page is cross-origin
 * isolated, single-threaded core everywhere else. The MT core has a fixed pool
 * of 32 pthreads and simply deadlocks when a command asks for more, hence the
 * explicit thread budget and the stall watchdog.
 */
import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { asset } from "@/lib/runtime";

let instance: { ff: FFmpeg; mt: boolean } | null = null;
let loading: Promise<{ ff: FFmpeg; mt: boolean }> | null = null;
let mtBroken = false;

/** 10-bit HEVC (and any libx265) needs pthreads, i.e. SharedArrayBuffer. */
export function mtAvailable(): boolean {
  return !mtBroken && globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";
}

async function load(onLog?: (line: string) => void): Promise<{ ff: FFmpeg; mt: boolean }> {
  const { FFmpeg } = await import("@ffmpeg/ffmpeg");
  const url = (p: string) => `${window.location.origin}${asset(`/ffmpeg/${p}`)}`;
  if (mtAvailable()) {
    const ff = new FFmpeg();
    try {
      await ff.load({ coreURL: url("mt/ffmpeg-core.js"), wasmURL: url("mt/ffmpeg-core.wasm"), workerURL: url("mt/ffmpeg-core.worker.js") });
      return { ff, mt: true };
    } catch (err) {
      // Typically a device that cannot reserve the 2 GB shared heap.
      ff.terminate();
      mtBroken = true;
      onLog?.(`Multi-threaded core unavailable (${String(err)}); using the single-threaded one`);
    }
  }
  const ff = new FFmpeg();
  await ff.load({ coreURL: url("umd/ffmpeg-core.js"), wasmURL: url("umd/ffmpeg-core.wasm") });
  return { ff, mt: false };
}

export async function loadCore(onLog?: (line: string) => void): Promise<{ ff: FFmpeg; mt: boolean }> {
  if (instance) return instance;
  loading ??= load(onLog).then((i) => (instance = i));
  try {
    return await loading;
  } finally {
    loading = null;
  }
}

export const loadFFmpeg = async (onLog?: (line: string) => void): Promise<FFmpeg> => (await loadCore(onLog)).ff;

/** Drop the instance: frees the heap and makes the next export start clean. */
export function terminateFFmpeg() {
  instance?.ff.terminate();
  instance = null;
}

/**
 * After an export: the MT core holds 2 GB for as long as it lives and reloads
 * from cache in under a second, so drop it; the small one just loses its files.
 */
export async function releaseCore(ff: FFmpeg, mt: boolean, files: string[]) {
  if (mt) terminateFFmpeg();
  else for (const f of files) await ff.deleteFile(f).catch(() => 0);
}

export interface ThreadBudget {
  decode: number;
  filter: number;
  encode: number;
}

/**
 * Every slice-threaded scaler owns `filter` threads, the graph shares another
 * `filter`: 2 main scalers + graph + decode + encode ≤ 4·3 + 4 + 8 = 24 of 32
 * (backdrop scalers are pinned to one). `null` on the single-threaded core,
 * where any thread request fails.
 */
export function threadBudget(mt: boolean): ThreadBudget | null {
  if (!mt) return null;
  const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.floor(v)));
  return { decode: clamp(cores / 3, 1, 4), filter: clamp(cores / 3, 1, 4), encode: clamp(cores - 4, 2, 8) };
}

/** Nothing logged and no progress for this long = deadlocked pool. */
const STALL_MS = 120_000;

/**
 * Run one command. Any failure (non-zero exit, wasm abort, out of memory,
 * stall) throws a readable error *and* discards the instance, because an
 * aborted core keeps failing every later export.
 */
export async function runFFmpeg(
  ff: FFmpeg,
  args: string[],
  o: { onLog?: (line: string) => void; onProgress?: (ratio: number) => void } = {},
): Promise<void> {
  const tail: string[] = [];
  let alive = Date.now();
  let stalled = false;
  const onLog = ({ message }: { message: string }) => {
    alive = Date.now();
    tail.push(message);
    if (tail.length > 60) tail.shift();
    o.onLog?.(message);
  };
  const onProgress = ({ progress }: { progress: number }) => {
    alive = Date.now();
    o.onProgress?.(Math.max(0, Math.min(1, progress || 0)));
  };
  const watchdog = setInterval(() => {
    if (Date.now() - alive < STALL_MS) return;
    stalled = true;
    terminateFFmpeg(); // rejects the pending exec
  }, 5000);
  ff.on("log", onLog);
  ff.on("progress", onProgress);
  try {
    const code = await ff.exec(args);
    if (code !== 0) throw new Error(`ffmpeg exited with code ${code}`);
  } catch (err) {
    terminateFFmpeg();
    const text = `${tail.join("\n")}\n${String(err)}`;
    const oom = /memory|bad_alloc|Cannot allocate|malloc/i.test(text);
    const cause = tail.filter((l) => /error|invalid|fail|cannot|unable/i.test(l)).slice(-2).join(" · ");
    throw new Error(
      stalled
        ? "The video encoder stopped responding and was reset — try again, or pick a smaller size"
        : oom
          ? "The video encoder ran out of memory — pick a smaller size (1440p / 1080p) or a shorter clip"
          : `Video encode failed: ${cause || (err instanceof Error ? err.message : String(err))}`,
    );
  } finally {
    clearInterval(watchdog);
    ff.off("log", onLog);
    ff.off("progress", onProgress);
  }
}

/** Read a result out of the virtual FS as a plain-buffer Blob. */
export async function readBlob(ff: FFmpeg, name: string, type: string): Promise<Blob> {
  const data = (await ff.readFile(name)) as Uint8Array;
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return new Blob([copy.buffer], { type });
}
