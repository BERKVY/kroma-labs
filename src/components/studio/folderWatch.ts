"use client";

/**
 * Wired ingest: watch a folder (SD card, camera in mass-storage mode, a phone's
 * import folder) through the File System Access API and pull new media into
 * the filmstrip as it lands. Polls — the API has no change events yet.
 */
import { del, get, set } from "idb-keyval";
import { importFiles } from "./actions";
import { store, type WatchState } from "./store";
import { notify } from "./motion/MotionToast";

const MEDIA = /\.(dng|heic|heif|jpe?g|png|webp|avif|tiff?|mov|mp4|m4v)$/i;
const POLL_MS = 3000;
const MAX_DEPTH = 4;
const MAX_ENTRIES = 20000;
const FIRST_SCAN_CAP = 60;
const HANDLE_KEY = "kroma.watch.handle";

type DirHandle = FileSystemDirectoryHandle & {
  values(): AsyncIterable<FileSystemHandle>;
  queryPermission?(d: { mode: "read" }): Promise<PermissionState>;
  requestPermission?(d: { mode: "read" }): Promise<PermissionState>;
};

export const supportsFolderWatch = () =>
  typeof window !== "undefined" && "showDirectoryPicker" in window;

const setWatch = (patch: Partial<WatchState>) => store.set((s) => ({ watch: { ...s.watch, ...patch } }));

let handle: DirHandle | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let seen = new Set<string>();
let scanning = false;

async function walk(dir: DirHandle, depth: number, out: { file: File; key: string }[], path: string, budget: { n: number }) {
  for await (const entry of dir.values()) {
    if (budget.n-- <= 0) return;
    if (entry.kind === "directory") {
      // Skip hidden / system folders (.Trashes, $RECYCLE.BIN, .thumbnails …).
      if (depth < MAX_DEPTH && !/^[.$]/.test(entry.name)) {
        await walk(entry as DirHandle, depth + 1, out, `${path}/${entry.name}`, budget);
      }
    } else if (MEDIA.test(entry.name) && !entry.name.startsWith("._")) {
      try {
        const file = await (entry as FileSystemFileHandle).getFile();
        out.push({ file, key: `${path}/${entry.name}|${file.size}|${file.lastModified}` });
      } catch {
        /* file vanished or still being written */
      }
    }
  }
}

async function scan(first: boolean) {
  if (!handle || scanning) return;
  scanning = true;
  try {
    const found: { file: File; key: string }[] = [];
    await walk(handle, 0, found, "", { n: MAX_ENTRIES });
    const fresh = found.filter((f) => !seen.has(f.key));
    fresh.forEach((f) => seen.add(f.key));
    setWatch({ files: found.length, lastScan: Date.now(), error: null });
    if (!fresh.length) return;

    let batch = fresh;
    if (first && fresh.length > FIRST_SCAN_CAP) {
      // A whole DCIM folder: start with the newest frames only.
      batch = [...fresh].sort((a, b) => b.file.lastModified - a.file.lastModified).slice(0, FIRST_SCAN_CAP);
      notify.info(`${fresh.length} files found — importing the newest ${FIRST_SCAN_CAP}; new arrivals stream in live`);
    } else if (!first) {
      notify.info(`${fresh.length} new file${fresh.length === 1 ? "" : "s"} from ${handle.name}`);
    }
    // Wait for a file to stop growing before importing it (camera still writing).
    if (!first) await new Promise((r) => setTimeout(r, 800));
    await importFiles(
      batch.map((b) => b.file),
      "folder",
    );
    store.set((s) => ({ watch: { ...s.watch, imported: s.watch.imported + batch.length } }));
  } catch (err) {
    setWatch({ error: err instanceof Error ? err.message : "Folder unavailable — was the drive unplugged?" });
    if (err instanceof DOMException && (err.name === "NotFoundError" || err.name === "NotAllowedError")) stopWatching();
  } finally {
    scanning = false;
  }
}

function loop() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (!handle) return;
    if (document.visibilityState === "visible") await scan(false);
    loop();
  }, POLL_MS);
}

async function begin(h: DirHandle) {
  handle = h;
  seen = new Set();
  setWatch({ name: h.name, active: true, files: 0, imported: 0, error: null, canResume: false });
  await set(HANDLE_KEY, h).catch(() => 0);
  await scan(true);
  loop();
}

export async function pickAndWatch() {
  if (!supportsFolderWatch()) return false;
  try {
    const h = (await (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker({
      id: "kroma-watch",
      mode: "read",
      startIn: "pictures",
    })) as DirHandle;
    await begin(h);
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return false;
    setWatch({ error: err instanceof Error ? err.message : "Could not open folder" });
    return false;
  }
}

/** After a reload: offer to resume the last watched folder (needs a click for permission). */
export async function checkResumable() {
  if (!supportsFolderWatch()) return;
  const h = (await get(HANDLE_KEY).catch(() => null)) as DirHandle | null;
  if (h) setWatch({ name: h.name, canResume: true });
}

export async function resumeWatching() {
  const h = (await get(HANDLE_KEY).catch(() => null)) as DirHandle | null;
  if (!h) return false;
  const perm = (await h.requestPermission?.({ mode: "read" })) ?? "granted";
  if (perm !== "granted") {
    setWatch({ error: "Permission denied" });
    return false;
  }
  await begin(h);
  return true;
}

export function stopWatching(forget = false) {
  clearTimeout(timer);
  handle = null;
  setWatch({ active: false, canResume: !forget && !!store.get().watch.name });
  if (forget) {
    del(HANDLE_KEY).catch(() => 0);
    setWatch({ name: null, files: 0, imported: 0, canResume: false });
  }
}

export async function rescanNow() {
  await scan(false);
}

// ------------------------------------------------ drag & drop folders --
type Entry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (cb: (f: File) => void, err: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (cb: (e: Entry[]) => void, err: (e: unknown) => void) => void };
};

/** Flatten a drop that may contain whole folders (webkitGetAsEntry). */
export async function filesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const entries = Array.from(dt.items ?? [])
    .map((i) => (i.kind === "file" ? (i as DataTransferItem & { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() : null))
    .filter(Boolean) as Entry[];
  if (!entries.length || !entries.some((e) => e.isDirectory)) return Array.from(dt.files);
  const out: File[] = [];
  const visit = async (e: Entry, depth: number): Promise<void> => {
    if (out.length > 2000) return;
    if (e.isFile && e.file) {
      const f = await new Promise<File | null>((res) => e.file!(res, () => res(null)));
      if (f && (MEDIA.test(f.name) || /\.(cube|json)$/i.test(f.name))) out.push(f);
    } else if (e.isDirectory && e.createReader && depth < MAX_DEPTH && !/^[.$]/.test(e.name)) {
      const reader = e.createReader();
      for (;;) {
        const batch = await new Promise<Entry[]>((res) => reader.readEntries(res, () => res([])));
        if (!batch.length) break;
        for (const child of batch) await visit(child, depth + 1);
      }
    }
  };
  for (const e of entries) await visit(e, 0);
  return out;
}

// ------------------------------------------------------- clipboard --
const extFor = (type: string) =>
  ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" })[type] ?? "png";

/** Ctrl/⌘+V anywhere: screenshots get a timestamped name instead of "image.png". */
export function filesFromClipboard(e: ClipboardEvent): File[] {
  const files = Array.from(e.clipboardData?.files ?? []);
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return files.map((f, i) =>
    /^image\.\w+$/i.test(f.name) || !f.name
      ? new File([f], `Pasted_${ts}${files.length > 1 ? `_${i + 1}` : ""}.${extFor(f.type)}`, { type: f.type, lastModified: Date.now() })
      : f,
  );
}
