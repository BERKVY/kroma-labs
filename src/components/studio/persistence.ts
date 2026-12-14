"use client";

/**
 * Auto-save & crash recovery. The working set (original files + every frame's
 * grade, LUTs, delivery settings) lives in IndexedDB, so a refresh or a tab
 * crash never costs a 20-minute grade.
 *
 *  kroma.ws.v1          → metadata (small, rewritten on every change, debounced)
 *  kroma.ws.file.<id>   → the original File, written once per frame
 */
import { createStore, del, delMany, get, keys, set } from "idb-keyval";
import { defaultParams, mergeParams } from "@/engine/params";
import { decodeItems, selectItem } from "./actions";
import { store, type LutEntry, type MediaItem, type StudioState } from "./store";
import { notify } from "./motion/MotionToast";

const db = typeof indexedDB !== "undefined" ? createStore("kroma-labs", "workspace") : undefined;
const META = "kroma.ws.v1";
const FILE = (id: string) => `kroma.ws.file.${id}`;
/** Files above this stay out of IndexedDB (long 4K clips); their grade is still kept. */
const MAX_PERSIST_BYTES = 1024 * 1024 * 1024;

interface SavedItem {
  id: string;
  name: string;
  kind: MediaItem["kind"];
  params: MediaItem["params"];
  presetId: string | null;
  origin?: MediaItem["origin"];
  bytes: number;
  persisted: boolean;
}
interface Meta {
  v: 1;
  savedAt: number;
  activeId: string | null;
  params: StudioState["params"];
  items: SavedItem[];
  luts: LutEntry[];
  activeLutId: string | null;
  delivery: StudioState["delivery"];
}

let restoring = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const written = new Set<string>();

async function save() {
  if (!db || restoring) return;
  const s = store.get();
  const items = s.items.filter((i) => i.status !== "error");
  try {
    for (const it of items) {
      if (written.has(it.id) || it.bytes > MAX_PERSIST_BYTES) continue;
      await set(FILE(it.id), it.file, db);
      written.add(it.id);
    }
    const meta: Meta = {
      v: 1,
      savedAt: Date.now(),
      activeId: s.activeId,
      params: s.params,
      items: items.map((i) => ({
        id: i.id,
        name: i.name,
        kind: i.kind,
        params: i.id === s.activeId ? s.params : i.params,
        presetId: i.presetId,
        origin: i.origin,
        bytes: i.bytes,
        persisted: written.has(i.id),
      })),
      luts: s.luts,
      activeLutId: s.activeLutId,
      delivery: s.delivery,
    };
    await set(META, meta, db);
    // Garbage-collect files of frames that were removed.
    const live = new Set(items.map((i) => FILE(i.id)));
    const stale = (await keys(db)).filter((k) => typeof k === "string" && k.startsWith("kroma.ws.file.") && !live.has(k));
    if (stale.length) {
      await delMany(stale, db);
      stale.forEach((k) => written.delete(String(k).slice("kroma.ws.file.".length)));
    }
  } catch (err) {
    // Quota exceeded etc. — never break the editor over a background save.
    console.warn("[KROMA] auto-save skipped:", err);
  }
}

const schedule = () => {
  clearTimeout(timer);
  timer = setTimeout(save, 700);
};

/** Watch the store and persist the slices that matter. */
export function startAutoSave(): () => void {
  if (!db) return () => {};
  let prev = store.get();
  const unsub = store.subscribe(() => {
    const s = store.get();
    if (
      s.items !== prev.items ||
      s.params !== prev.params ||
      s.activeId !== prev.activeId ||
      s.luts !== prev.luts ||
      s.activeLutId !== prev.activeLutId ||
      s.delivery !== prev.delivery
    )
      schedule();
    prev = s;
  });
  const flush = () => {
    if (document.visibilityState === "hidden") save();
  };
  document.addEventListener("visibilitychange", flush);
  navigator.storage?.persist?.().catch(() => 0);
  return () => {
    unsub();
    document.removeEventListener("visibilitychange", flush);
  };
}

/** Rebuild the last session: same ids, same per-frame grades, same LUTs and delivery. */
export async function restoreWorkspace(): Promise<boolean> {
  if (!db) return false;
  let meta: Meta | undefined;
  try {
    meta = await get<Meta>(META, db);
  } catch {
    return false;
  }
  if (!meta || meta.v !== 1 || !meta.items.length) return false;
  restoring = true;
  try {
    const items: MediaItem[] = [];
    let missing = 0;
    for (const it of meta.items) {
      const file = it.persisted ? await get<File>(FILE(it.id), db).catch(() => undefined) : undefined;
      if (!file) {
        missing++;
        continue;
      }
      written.add(it.id);
      items.push({
        id: it.id,
        file: file instanceof File ? file : new File([file], it.name),
        name: it.name,
        kind: it.kind,
        status: "decoding",
        width: 0,
        height: 0,
        bytes: it.bytes,
        params: mergeParams(it.params ?? defaultParams()),
        presetId: it.presetId,
        origin: it.origin ?? "restored",
      });
    }
    if (!items.length) return false;
    const s = store.get();
    store.set({
      items: [...items, ...s.items],
      luts: meta.luts?.length ? meta.luts : s.luts,
      activeLutId: meta.activeLutId ?? s.activeLutId,
      delivery: { ...s.delivery, ...meta.delivery },
      restored: true,
    });
    const ago = Math.max(1, Math.round((Date.now() - meta.savedAt) / 60000));
    notify.success(
      `Workspace restored — ${items.length} frame${items.length === 1 ? "" : "s"} from ${ago < 60 ? `${ago} min` : `${Math.round(ago / 60)} h`} ago` +
        (missing ? ` (${missing} large clip${missing === 1 ? "" : "s"} not cached)` : ""),
    );
    await decodeItems(items);
    const target = meta.activeId && items.some((i) => i.id === meta!.activeId) ? meta.activeId : items[0].id;
    const t = store.get().items.find((i) => i.id === target);
    if (t?.status === "ready") {
      selectItem(target);
      if (target === meta.activeId) store.set({ params: mergeParams(meta.params) });
    }
    return true;
  } finally {
    restoring = false;
    schedule();
  }
}

export async function clearWorkspace() {
  if (!db) return;
  const all = await keys(db);
  await delMany(all, db);
  written.clear();
  await del(META, db).catch(() => 0);
}
