"use client";

import { useSyncExternalStore } from "react";
import type { Telemetry } from "@/engine/decoder";
import type { CubeLut } from "@/engine/cubeLut";
import type { Histogram, GradingEngine } from "@/engine/webglPipeline";
import { defaultParams, type GradeParams } from "@/engine/params";
import { BUILT_IN_PRESETS, type Preset } from "@/engine/presets";
import type { FillMode } from "@/engine/canvasFill";
import type { OutputFormat, PlatformId, SearchStep } from "@/engine/smartCompressor";

export interface MediaItem {
  id: string;
  file: File;
  name: string;
  kind: "image" | "video";
  status: "decoding" | "ready" | "error";
  width: number;
  height: number;
  bytes: number;
  thumb?: string;
  telemetry?: Telemetry;
  decoder?: string;
  duration?: number;
  error?: string;
  source?: HTMLCanvasElement | HTMLVideoElement;
  params: GradeParams;
  presetId: string | null;
  exportedAt?: number;
  /** Where it came from — shown in the filmstrip. */
  origin?: "local" | "wifi" | "folder" | "paste" | "restored";
}

export interface LutEntry {
  id: string;
  name: string;
  lut: CubeLut;
}

export interface ExportResult {
  id: string;
  itemId: string;
  kind: "image" | "video";
  url: string;
  blob: Blob;
  fileName: string;
  bytes: number;
  originalBytes: number;
  width: number;
  height: number;
  format: OutputFormat | "mp4";
  quality: number;
  ssim: number | null;
  steps: SearchStep[];
  encoder: string;
  resample: string;
  platformId: PlatformId;
  maxBytes: number;
  overBudget: boolean;
  gpsStripped: boolean;
  elapsedMs: number;
  mode: string;
  notes: string[];
}

export interface BridgeState {
  status: "connecting" | "online" | "unavailable" | "offline";
  device: string | null;
  incoming: Record<string, { name: string; received: number; total: number }>;
  received: number;
}

export interface WatchState {
  name: string | null;
  active: boolean;
  files: number;
  imported: number;
  lastScan: number | null;
  error: string | null;
  canResume: boolean;
}

export type MockupMode = "off" | "feed" | "story";

export type ControlTab = "light" | "color" | "hsl" | "curve" | "detail";

export interface StudioState {
  items: MediaItem[];
  activeId: string | null;
  params: GradeParams;
  luts: LutEntry[];
  activeLutId: string | null;
  presets: Preset[];
  favorites: string[];
  tab: ControlTab;
  view: {
    split: number | null;
    zoom: number;
    panX: number;
    panY: number;
    peek: boolean;
    altHeld: boolean;
    safeZone: boolean;
    grid: boolean;
  };
  delivery: {
    platformId: PlatformId;
    fillMode: FillMode;
    matteTone: "light" | "dark";
    stamp: boolean;
    sanitize: boolean;
    sharpenOutput: boolean;
    enforceSrgb: boolean;
    format: OutputFormat;
    targetMB: string;
    fileName: string;
    aspectLock: boolean;
  };
  job: {
    status: "idle" | "working" | "done" | "error";
    label: string;
    progress: number;
    steps: SearchStep[];
    batch: { done: number; total: number } | null;
  };
  lastExport: ExportResult | null;
  exports: ExportResult[];
  histogram: Histogram | null;
  palette: string[];
  igModalOpen: boolean;
  invalidPulse: number;
  confettiPulse: number;
  engineError: string | null;
  selectedIds: string[];
  hubOpen: boolean;
  changelogOpen: boolean;
  carouselOpen: boolean;
  mockup: { mode: MockupMode; bg: "dark" | "light" };
  bridge: BridgeState;
  watch: WatchState;
  zipBatch: boolean;
  restored: boolean;
}

const initial: StudioState = {
  items: [],
  activeId: null,
  params: defaultParams(),
  luts: [],
  activeLutId: null,
  presets: BUILT_IN_PRESETS,
  favorites: [],
  tab: "light",
  view: { split: null, zoom: 1, panX: 0, panY: 0, peek: false, altHeld: false, safeZone: false, grid: false },
  delivery: {
    platformId: "ig-portrait",
    fillMode: "ambient",
    matteTone: "light",
    stamp: true,
    sanitize: true,
    sharpenOutput: true,
    enforceSrgb: true,
    format: "jpeg",
    targetMB: "",
    fileName: "",
    aspectLock: true,
  },
  job: { status: "idle", label: "", progress: 0, steps: [], batch: null },
  lastExport: null,
  exports: [],
  histogram: null,
  palette: [],
  igModalOpen: false,
  invalidPulse: 0,
  confettiPulse: 0,
  engineError: null,
  selectedIds: [],
  hubOpen: false,
  changelogOpen: false,
  carouselOpen: false,
  mockup: { mode: "off", bg: "dark" },
  bridge: { status: "connecting", device: null, incoming: {}, received: 0 },
  watch: { name: null, active: false, files: 0, imported: 0, lastScan: null, error: null, canResume: false },
  zipBatch: true,
  restored: false,
};

let state: StudioState = initial;
const listeners = new Set<() => void>();

export const store = {
  get: () => state,
  set(patch: Partial<StudioState> | ((s: StudioState) => Partial<StudioState>)) {
    const next = typeof patch === "function" ? patch(state) : patch;
    state = { ...state, ...next };
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

/** Selector hook — selectors must return stable references (primitives or state slices). */
export function useStudio<T>(selector: (s: StudioState) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(state),
    () => selector(initial),
  );
}

// The WebGL engine lives outside React so slider drags never re-render the canvas tree.
let engine: GradingEngine | null = null;
export const setEngine = (e: GradingEngine | null) => {
  engine = e;
};
export const getEngine = () => engine;

export const activeItem = (s: StudioState) => s.items.find((i) => i.id === s.activeId) ?? null;

/** SSR-safe video check (the studio prerenders on the server). */
export const isVideoEl = (x: unknown): x is HTMLVideoElement =>
  typeof HTMLVideoElement !== "undefined" && x instanceof HTMLVideoElement;
