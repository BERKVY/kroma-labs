"use client";

import { useSyncExternalStore } from "react";
import type { Telemetry } from "@/engine/decoder";
import type { CubeLut } from "@/engine/cubeLut";
import type { Histogram, GradingEngine } from "@/engine/webglPipeline";
import { defaultParams, type GradeParams } from "@/engine/params";
import { BUILT_IN_PRESETS, type Preset } from "@/engine/presets";
import type { FillMode } from "@/engine/canvasFill";
import type { OutputFormat, PlatformId, SearchStep } from "@/engine/smartCompressor";
import type { LabsState } from "./labs";
import { DEFAULT_OVERRIDE, type DeliveryOverride, type Philosophy } from "@/engine/deliveryProfiles";
import type { VideoMeta } from "@/engine/mp4Probe";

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
  /** Container facts read straight from the MP4/MOV boxes (HDR transfer, bit depth, fps…). */
  video?: VideoMeta;
  /** The original carries an HDR gain map (iPhone / Ultra HDR photo). */
  hasGainMap?: boolean;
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
  format: OutputFormat | "mp4" | "png";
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
  /** Set when the file carries real HDR: 10-bit HLG video or a gain-map JPEG. */
  hdr?: "hlg" | "gainmap";
  /** Still → 60 fps music-story MP4. */
  story?: boolean;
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
    /** Composition overlay when `grid` is on. */
    gridMode: "thirds" | "golden";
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
    /** HandBrake-style advisor: philosophy + manual override. */
    philosophy: Philosophy;
    override: DeliveryOverride;
    /** [BETA] X: export a lossless PNG with one 99.6%-opaque pixel. */
    pngBypass: boolean;
    /** User chose "Keep 4K" on the Instagram advisory. */
    igKeep4k: boolean;
    /** HDR sources: keep 10-bit HLG, or tone-map to SDR BT.709. */
    hdr: "preserve" | "sdr";
    /** Anti-banding night dither: 1.5 % shadow-weighted micro-grain. */
    dither: boolean;
    /** Strict CFR 60 fps + GOP 60 + AAC 320 kb/s 48 kHz. */
    cfrLock: boolean;
    /** Music Story: slow push-in over 6 s, in percent. */
    storyMotion: 0 | 3;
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
  /** GPU pipeline health: "restoring" after a context loss, "fallback" = 2D renderer active. */
  gpu: "ok" | "restoring" | "fallback";
  /** Bumped after every successful source upload / context restore (drives thumbs + histogram). */
  renderEpoch: number;
  selectedIds: string[];
  hubOpen: boolean;
  changelogOpen: boolean;
  /** "Send to iPhone (QR)" dialog: the export being shared. */
  sendToPhone: ExportResult | null;
  carouselOpen: boolean;
  mockup: { mode: MockupMode; bg: "dark" | "light" };
  bridge: BridgeState;
  watch: WatchState;
  zipBatch: boolean;
  restored: boolean;
  /** 🧪 Labs: per-user flags (localStorage) + drawer. */
  labs: LabsState;
  labsOpen: boolean;
  /** [WIP] Spot Heal / Skin Smooth brush. size = fraction of the long edge. */
  brush: { mode: "off" | "smooth" | "heal" | "erase"; size: number };
  /** Bumped when a brush mask changes (engine re-upload). */
  brushEpoch: number;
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
  view: { split: null, zoom: 1, panX: 0, panY: 0, peek: false, altHeld: false, safeZone: false, grid: false, gridMode: "thirds" },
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
    philosophy: "sweet",
    override: { ...DEFAULT_OVERRIDE },
    pngBypass: false,
    igKeep4k: false,
    hdr: "preserve",
    dither: false,
    cfrLock: true,
    storyMotion: 3,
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
  gpu: "ok",
  renderEpoch: 0,
  selectedIds: [],
  hubOpen: false,
  changelogOpen: false,
  sendToPhone: null,
  carouselOpen: false,
  mockup: { mode: "off", bg: "dark" },
  bridge: { status: "connecting", device: null, incoming: {}, received: 0 },
  watch: { name: null, active: false, files: 0, imported: 0, lastScan: null, error: null, canResume: false },
  zipBatch: true,
  restored: false,
  labs: { enabled: {}, promoted: {} },
  labsOpen: false,
  brush: { mode: "off", size: 0.03 },
  brushEpoch: 0,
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
  // Dev-only test handle (tree-shaken from production builds).
  if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
    (window as unknown as { __kroma?: unknown }).__kroma = { store, getEngine: () => engine };
  }
};
export const getEngine = () => engine;

export const activeItem = (s: StudioState) => s.items.find((i) => i.id === s.activeId) ?? null;

/** SSR-safe video check (the studio prerenders on the server). */
export const isVideoEl = (x: unknown): x is HTMLVideoElement =>
  typeof HTMLVideoElement !== "undefined" && x instanceof HTMLVideoElement;
