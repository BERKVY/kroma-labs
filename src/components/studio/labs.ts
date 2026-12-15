"use client";

/**
 * Labs runtime: per-user flag state (localStorage), param gating and the
 * painted brush masks used by the Spot Heal / Skin Smooth tool.
 */
import { LAB_FEATURES, labById, type LabId, type LabStage } from "@/config/featureFlags";
import { LAB_PARAM_KEYS, defaultParams, type GradeParams } from "@/engine/params";
import { getEngine, store, type StudioState } from "./store";

const KEY = "kroma.labs.v1";

export interface LabsState {
  enabled: Partial<Record<LabId, boolean>>;
  promoted: Partial<Record<LabId, boolean>>;
}

export function loadLabs(): LabsState {
  if (typeof localStorage === "undefined") return { enabled: {}, promoted: {} };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<LabsState>;
    return { enabled: raw.enabled ?? {}, promoted: raw.promoted ?? {} };
  } catch {
    return { enabled: {}, promoted: {} };
  }
}

function save(l: LabsState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(l));
  } catch {
    /* private mode */
  }
}

export const labStage = (s: Pick<StudioState, "labs">, id: LabId): LabStage => (s.labs.promoted[id] ? "core" : labById(id).stage);
export const labEnabled = (s: Pick<StudioState, "labs">, id: LabId): boolean =>
  labStage(s, id) === "core" ? s.labs.enabled[id] !== false : (s.labs.enabled[id] ?? labById(id).defaultEnabled);

function updateLabs(fn: (l: LabsState) => LabsState) {
  const next = fn(store.get().labs);
  save(next);
  store.set({ labs: next });
}

export function setLabEnabled(id: LabId, on: boolean) {
  updateLabs((l) => ({ ...l, enabled: { ...l.enabled, [id]: on } }));
  if (!on) {
    // Switching a tool off returns its params to neutral for the current frame.
    const d = defaultParams();
    const keys = LAB_PARAM_KEYS[id] as readonly (keyof GradeParams)[];
    store.set((s) => {
      const params = { ...s.params } as Record<string, unknown>;
      for (const k of keys) params[k] = d[k];
      return { params: params as unknown as GradeParams };
    });
    if (id === "skinBrush") store.set((s) => ({ brush: { ...s.brush, mode: "off" } }));
    if (id === "horizon") store.set((s) => ({ view: { ...s.view, gridMode: "thirds" } }));
  }
}

export function promoteLab(id: LabId) {
  updateLabs((l) => ({ enabled: { ...l.enabled, [id]: true }, promoted: { ...l.promoted, [id]: true } }));
}

export function demoteLab(id: LabId) {
  updateLabs((l) => {
    const promoted = { ...l.promoted };
    delete promoted[id];
    return { ...l, promoted };
  });
}

/** Params with every disabled lab tool forced neutral (preview + export use this). */
export function gateParams(p: GradeParams, s: Pick<StudioState, "labs">): GradeParams {
  let out: GradeParams | null = null;
  const d = defaultParams();
  for (const f of LAB_FEATURES) {
    if (labEnabled(s, f.id)) continue;
    for (const k of LAB_PARAM_KEYS[f.id] as readonly (keyof GradeParams)[]) {
      if (p[k] !== d[k]) {
        out ??= { ...p };
        (out as unknown as Record<string, unknown>)[k] = d[k];
      }
    }
  }
  return out ?? p;
}

// ------------------------------------------------------------- brush masks --
/** Masks live in image space (≤1024 px long edge), one per frame, not persisted. */
const masks = new Map<string, HTMLCanvasElement>();
const MASK_EDGE = 1024;

export function maskFor(itemId: string, w: number, h: number, create = false): HTMLCanvasElement | null {
  let m = masks.get(itemId) ?? null;
  if (!m && create) {
    const s = Math.min(1, MASK_EDGE / Math.max(w, h));
    m = document.createElement("canvas");
    m.width = Math.max(1, Math.round(w * s));
    m.height = Math.max(1, Math.round(h * s));
    // Opaque black base: strengths live in R (smooth) / G (heal), alpha stays 1.
    const ctx = m.getContext("2d")!;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, m.width, m.height);
    masks.set(itemId, m);
  }
  return m;
}

/**
 * Paint a soft round dab into the mask. `x`,`y` are 0..1 image coords, `radius`
 * is a fraction of the image's long edge. Smooth → red channel, heal → green.
 */
export function paintDab(itemId: string, w: number, h: number, x: number, y: number, radius: number, mode: "smooth" | "heal" | "erase") {
  const m = maskFor(itemId, w, h, true)!;
  const ctx = m.getContext("2d")!;
  const r = Math.max(1, radius * Math.max(m.width, m.height));
  const cx = x * m.width;
  const cy = y * m.height;
  ctx.save();
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  if (mode === "erase") {
    ctx.globalCompositeOperation = "source-over";
    g.addColorStop(0, "rgba(0,0,0,0.9)");
    g.addColorStop(1, "rgba(0,0,0,0)");
  } else {
    // Additive intensities (alpha 1): repeated dabs build up, channels stay independent.
    ctx.globalCompositeOperation = "lighter";
    const at = (v: number) => (mode === "smooth" ? `rgb(${v},0,0)` : `rgb(0,${v},0)`);
    g.addColorStop(0, at(150));
    g.addColorStop(0.6, at(90));
    g.addColorStop(1, at(0));
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function clearMask(itemId: string) {
  masks.delete(itemId);
  getEngine()?.setBrushMask(null);
  store.set((s) => ({ brushEpoch: s.brushEpoch + 1 }));
}

export const hasMask = (itemId: string) => masks.has(itemId);

/** The mask the engine should use for a frame (null when the brush tool is off). */
export const brushMaskFor = (itemId: string | null | undefined, s: Pick<StudioState, "labs">) =>
  itemId && labEnabled(s, "skinBrush") ? (masks.get(itemId) ?? null) : null;
