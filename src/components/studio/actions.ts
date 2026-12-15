"use client";

import { store, getEngine, activeItem, type MediaItem, type ExportResult, type StudioState } from "./store";
import { classify, decodeMedia, DecodeError } from "@/engine/decoder";
import { parseCube, writeCube, LutParseError } from "@/engine/cubeLut";
import {
  defaultParams,
  mergeParams,
  type CurvePoint,
  type CurveChannel,
  type GradeParams,
  type HslKey,
  type ScalarKey,
} from "@/engine/params";
import {
  exportPresetsJson,
  loadCustomPresets,
  loadFavorites,
  parsePresetsJson,
  saveCustomPresets,
  saveFavorites,
  BUILT_IN_PRESETS,
  type Preset,
} from "@/engine/presets";
import { composeForPlatform, exifStamp, outputSize, type Composition } from "@/engine/canvasFill";
import { lanczosResize, optimize } from "@/engine/compressorClient";
import { buildExif } from "@/engine/exifWriter";
import { composeGainMap, embedGainMap, encodeGainMap, extractGainMap, gainMapBytes, hasGainMap } from "@/engine/gainMap";
import { probeMp4 } from "@/engine/mp4Probe";
import { MB, outputSharpen, resolvePlatform, type PlatformSpec } from "@/engine/smartCompressor";
import { resolvePhotoPlatform, resolveVideoPlan } from "@/engine/deliveryProfiles";
import { notify } from "./motion/MotionToast";
import { brushMaskFor, gateParams, labEnabled, loadLabs } from "./labs";

const uid = () => Math.random().toString(36).slice(2, 10);
const MAX_FILE_BYTES = 2 * 1024 * MB;

// ---------------------------------------------------------------- boot --
export function hydrate() {
  const custom = loadCustomPresets();
  store.set({ presets: [...BUILT_IN_PRESETS, ...custom], favorites: loadFavorites(), labs: loadLabs() });
}

// --------------------------------------------------------------- media --
export function flagInvalid(message: string) {
  store.set((s) => ({ invalidPulse: s.invalidPulse + 1 }));
  notify.error(message);
}

export async function importFiles(list: FileList | File[], origin: MediaItem["origin"] = "local") {
  const files = Array.from(list);
  const cubes = files.filter((f) => /\.cube$/i.test(f.name));
  const jsons = files.filter((f) => /\.json$/i.test(f.name));
  const media = files.filter((f) => !cubes.includes(f) && !jsons.includes(f));
  for (const c of cubes) await loadLutFile(c);
  for (const j of jsons) await importPresetsFile(j);

  const accepted: MediaItem[] = [];
  for (const file of media) {
    const kind = classify(file);
    if (!kind) {
      flagInvalid(`“${file.name}” isn’t an image, video, .cube or preset file`);
      continue;
    }
    if (file.size > MAX_FILE_BYTES) {
      flagInvalid(`“${file.name}” exceeds the 2 GB in-browser limit`);
      continue;
    }
    accepted.push({
      id: uid(),
      file,
      name: file.name,
      kind,
      status: "decoding",
      width: 0,
      height: 0,
      bytes: file.size,
      params: defaultParams(),
      presetId: null,
      origin,
    });
  }
  if (!accepted.length) return [];
  store.set((s) => ({ items: [...s.items, ...accepted] }));
  await decodeItems(accepted);
  return accepted.map((a) => a.id);
}

/** Decode queued items (also used by crash recovery, which restores ids + grades). */
export async function decodeItems(accepted: MediaItem[]) {
  for (const item of accepted) {
    try {
      const d = await decodeMedia(item.file);
      patchItem(item.id, {
        status: "ready",
        width: d.width,
        height: d.height,
        thumb: d.thumb,
        telemetry: d.telemetry,
        decoder: d.decoder,
        duration: d.duration,
        source: d.source,
        ...(await containerFacts(item)),
      });
      if (!store.get().activeId) selectItem(item.id);
    } catch (err) {
      patchItem(item.id, {
        status: "error",
        error: err instanceof DecodeError ? err.message : "Decode failed",
      });
      flagInvalid(`${item.name}: ${err instanceof Error ? err.message : "decode failed"}`);
    }
  }
}

/** HDR facts the decoders don't expose: video transfer / bit depth, photo gain map. */
async function containerFacts(item: MediaItem): Promise<Partial<MediaItem>> {
  try {
    if (item.kind === "video") return { video: (await probeMp4(item.file)) ?? undefined };
    return { hasGainMap: await hasGainMap(item.file) };
  } catch {
    return {}; // informational only, never blocks an import
  }
}

export function patchItem(id: string, patch: Partial<MediaItem>) {
  store.set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
}

/** Persist the working params back into the active item (on switch / before export). */
export function commitParams() {
  const s = store.get();
  if (!s.activeId) return;
  patchItem(s.activeId, { params: s.params });
}

export function selectItem(id: string) {
  const s = store.get();
  const item = s.items.find((i) => i.id === id);
  if (!item || item.status !== "ready") return;
  commitParams();
  const prev = activeItem(store.get());
  if (prev?.source instanceof HTMLVideoElement && prev.id !== id) prev.source.pause();
  store.set({ activeId: id, params: item.params, view: { ...s.view, zoom: 1, panX: 0, panY: 0 } });
}

export function removeItem(id: string) {
  const s = store.get();
  const item = s.items.find((i) => i.id === id);
  if (item?.source instanceof HTMLVideoElement) {
    item.source.pause();
    URL.revokeObjectURL(item.source.src);
  }
  const items = s.items.filter((i) => i.id !== id);
  const nextActive = s.activeId === id ? (items.find((i) => i.status === "ready")?.id ?? null) : s.activeId;
  store.set({
    items,
    activeId: nextActive,
    selectedIds: s.selectedIds.filter((x) => x !== id),
    params: items.find((i) => i.id === nextActive)?.params ?? defaultParams(),
  });
}

// -------------------------------------------------------------- params --
export function setParam(key: ScalarKey, value: number) {
  store.set((s) => ({ params: { ...s.params, [key]: value } }));
}
export function setHsl(channel: HslKey, field: "h" | "s" | "l", value: number) {
  store.set((s) => ({
    params: { ...s.params, hsl: { ...s.params.hsl, [channel]: { ...s.params.hsl[channel], [field]: value } } },
  }));
}
export function setCurve(channel: CurveChannel, points: CurvePoint[]) {
  store.set((s) => ({ params: { ...s.params, curves: { ...s.params.curves, [channel]: points } } }));
}
export function resetParams(keys?: (keyof GradeParams)[]) {
  const d = defaultParams();
  store.set((s) => {
    if (!keys) return { params: { ...d, lutMix: s.params.lutMix } };
    const p = { ...s.params } as GradeParams;
    for (const k of keys) (p as unknown as Record<string, unknown>)[k] = d[k];
    return { params: p };
  });
}
export function applyPreset(p: Preset) {
  store.set((s) => ({ params: mergeParams({ ...p.params, lutMix: s.params.lutMix }) }));
  const s = store.get();
  if (s.activeId) patchItem(s.activeId, { presetId: p.id });
  notify.info(`Preset applied — ${p.name}`);
}
export function syncGradeToAll() {
  syncGrade("all");
}

/** Lightroom-style Sync: copy the working grade to the selected (or all) frames. */
export function syncGrade(scope: "selected" | "all") {
  commitParams();
  const s = store.get();
  const targets = new Set(scope === "all" ? s.items.map((i) => i.id) : s.selectedIds);
  if (s.activeId) targets.delete(s.activeId);
  if (!targets.size) return flagInvalid(scope === "selected" ? "Select frames in the filmstrip first (Ctrl/⌘-click)" : "Import more frames to sync to");
  const presetId = activeItem(s)?.presetId ?? null;
  store.set({ items: s.items.map((i) => (targets.has(i.id) ? { ...i, params: s.params, presetId } : i)) });
  notify.success(`Grade synced to ${targets.size} frame${targets.size === 1 ? "" : "s"}`);
}

// ------------------------------------------------------------ selection --
let anchorId: string | null = null;
export function toggleSelect(id: string, mode: "toggle" | "range") {
  const s = store.get();
  if (mode === "range" && anchorId) {
    const ids = s.items.map((i) => i.id);
    const [a, b] = [ids.indexOf(anchorId), ids.indexOf(id)].sort((x, y) => x - y);
    if (a >= 0 && b >= 0) {
      const range = ids.slice(a, b + 1);
      store.set({ selectedIds: Array.from(new Set([...s.selectedIds, ...range])) });
      return;
    }
  }
  anchorId = id;
  store.set({
    selectedIds: s.selectedIds.includes(id) ? s.selectedIds.filter((x) => x !== id) : [...s.selectedIds, id],
  });
}
export function selectAll() {
  store.set((s) => ({ selectedIds: s.items.filter((i) => i.status === "ready").map((i) => i.id) }));
}
export function clearSelection() {
  anchorId = null;
  store.set({ selectedIds: [] });
}

// ---------------------------------------------------------------- LUTs --
export async function loadLutFile(file: File) {
  try {
    const lut = parseCube(await file.text(), file.name.replace(/\.cube$/i, ""));
    const entry = { id: uid(), name: lut.title || file.name, lut };
    store.set((s) => ({ luts: [...s.luts, entry], activeLutId: entry.id }));
    notify.success(`LUT loaded — ${entry.name} · ${lut.size}³`);
  } catch (err) {
    flagInvalid(err instanceof LutParseError ? err.message : `Could not parse ${file.name}`);
  }
}
export function setActiveLut(id: string | null) {
  store.set({ activeLutId: id });
}

// ------------------------------------------------------------- presets --
export function saveCurrentAsPreset(name: string) {
  const s = store.get();
  const preset: Preset = {
    id: `custom-${uid()}`,
    name: name.trim().slice(0, 48) || "Untitled Grade",
    tag: "Custom",
    builtIn: false,
    params: s.params,
  };
  const presets = [...s.presets, preset];
  store.set({ presets });
  saveCustomPresets(presets);
  notify.success(`Saved “${preset.name}” to your presets`);
}
export function deletePreset(id: string) {
  const presets = store.get().presets.filter((p) => p.id !== id || p.builtIn);
  store.set({ presets });
  saveCustomPresets(presets);
}
export function toggleFavorite(id: string) {
  const favs = store.get().favorites;
  const next = favs.includes(id) ? favs.filter((f) => f !== id) : [...favs, id];
  store.set({ favorites: next });
  saveFavorites(next);
}
export function downloadPresets() {
  const custom = store.get().presets.filter((p) => !p.builtIn);
  const list = custom.length ? custom : store.get().presets;
  downloadBlob(exportPresetsJson(list), "kroma-presets.json");
  notify.success(`Exported ${list.length} preset${list.length === 1 ? "" : "s"} as JSON`);
}
export async function importPresetsFile(file: File) {
  try {
    const imported = parsePresetsJson(await file.text());
    const presets = [...store.get().presets, ...imported];
    store.set({ presets });
    saveCustomPresets(presets);
    notify.success(`Imported ${imported.length} preset${imported.length === 1 ? "" : "s"}`);
  } catch (err) {
    flagInvalid(err instanceof Error ? err.message : "Invalid preset JSON");
  }
}

// --------------------------------------------------------------- export --
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Platform spec after the delivery advisor (philosophy + HandBrake override) is applied. */
export function deliveryPlatform(s: StudioState, item?: Pick<MediaItem, "width" | "height"> | null): PlatformSpec {
  const base = resolvePlatform(s.delivery.platformId, s.delivery.aspectLock);
  return resolvePhotoPlatform(base, s.delivery, item ? { w: item.width, h: item.height } : undefined);
}

const targetMB = (d: StudioState["delivery"]) => {
  const mb = parseFloat(d.targetMB);
  return Number.isFinite(mb) && mb > 0.05 ? mb : null;
};

/** What a video export will really be: the wizard shows it and the export runs it. */
export function videoPlanFor(d: StudioState["delivery"], item: Pick<MediaItem, "duration" | "video"> | null, mt: boolean) {
  return resolveVideoPlan(resolvePlatform(d.platformId, d.aspectLock), d, targetMB(d), item?.duration, item?.video, mt);
}

/**
 * [BETA] X "lossless PNG alpha bypass": one pixel at 254/255 alpha so the file
 * is a true-colour PNG with transparency. X's 2019 rules flatten transparency
 * and usually convert large PNGs to JPEG, so this stays experimental.
 */
async function encodeAlphaPng(img: ImageData, maxBytes: number): Promise<{ blob: Blob; w: number; h: number; scaled: boolean }> {
  let src = img;
  let scaled = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    const c = document.createElement("canvas");
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext("2d")!;
    const d = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
    d.data[3] = 254; // the micro-alpha pixel (top-left)
    ctx.putImageData(d, 0, 0);
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("PNG encode failed"))), "image/png"));
    if (blob.size <= maxBytes || src.width < 640) return { blob, w: src.width, h: src.height, scaled };
    const f = Math.sqrt(maxBytes / blob.size) * 0.97;
    const r = await lanczosResize(src, Math.round(src.width * f), Math.round(src.height * f));
    src = r.image;
    scaled = true;
  }
  throw new Error("PNG could not fit the X 5 MB limit");
}

export function effectiveMaxBytes(s: StudioState, p: PlatformSpec) {
  const custom = parseFloat(s.delivery.targetMB);
  return Number.isFinite(custom) && custom > 0.05 ? custom * MB : p.maxBytes;
}

function outName(item: MediaItem, s: StudioState, p: PlatformSpec, ext: string) {
  const base = (s.delivery.fileName.trim() || item.name.replace(/\.[^.]+$/, "")).replace(/[^\w\-. ]+/g, "_");
  const surface = ext === "mp4" && !p.supportsVideo ? "IG" : p.short; // a 9:16 clip isn't "4:5"
  return `${base}_KROMA_${surface.replace(/[^\w]/g, "")}.${ext}`;
}

function setJob(patch: Partial<StudioState["job"]>) {
  store.set((s) => ({ job: { ...s.job, ...patch } }));
}

const monoFont = () =>
  typeof document === "undefined"
    ? "monospace"
    : getComputedStyle(document.body).getPropertyValue("--font-jetbrains").trim() || "ui-monospace, monospace";

/** Full-resolution grade, then frame composition at the delivery size. */
async function renderPhoto(item: MediaItem, s: StudioState, p: PlatformSpec) {
  const engine = getEngine();
  if (!engine || !item.source) throw new Error("Engine not ready");
  const target = outputSize(item, p);

  // 1. Grade at working resolution (grain pinned to delivery pixels).
  setJob({ label: "Rendering grade", progress: 0.1 });
  if (!engine.setSource(item.source, item.width, item.height)) throw new Error("GPU unavailable — export needs WebGL2 (retry after the GPU restores)");
  engine.setBrushMask(brushMaskFor(item.id, s));
  const graded = engine.renderToImageData(item.width, item.height, {
    params: gateParams(item.params, s),
    grainRes: [target.w, target.h],
  });

  // 2. Frame composition + Lanczos3.
  setJob({ label: "Lanczos3 resample", progress: 0.3 });
  return composeForPlatform(
    graded,
    p,
    {
      mode: s.delivery.fillMode,
      matteTone: s.delivery.matteTone,
      stamp: s.delivery.stamp ? exifStamp(item.telemetry) : undefined,
      palette: s.palette,
      monoFont: monoFont(),
    },
    lanczosResize,
  );
}

async function exportImage(item: MediaItem, s: StudioState, p: PlatformSpec): Promise<ExportResult> {
  const t0 = performance.now();
  const comp = await renderPhoto(item, s, p);

  // 2b. [BETA] X lossless PNG path.
  if (p.id === "x" && s.delivery.pngBypass) {
    setJob({ label: "Encoding PNG", progress: 0.6, steps: [] });
    const png = await encodeAlphaPng(comp.image, Math.min(effectiveMaxBytes(s, p), 5 * MB));
    const notes = ["[BETA] Lossless PNG · 1 px at 254/255 alpha (X may still convert)", "PNG carries no EXIF"];
    if (png.scaled) notes.push(`Downscaled to ${png.w}×${png.h} to stay under 5 MB`);
    return {
      id: uid(),
      itemId: item.id,
      kind: "image",
      url: URL.createObjectURL(png.blob),
      blob: png.blob,
      fileName: outName(item, s, p, "png"),
      bytes: png.blob.size,
      originalBytes: item.bytes,
      width: png.w,
      height: png.h,
      format: "png",
      quality: 100,
      ssim: null,
      steps: [],
      encoder: "Canvas PNG (lossless)",
      resample: comp.resample,
      platformId: p.id,
      maxBytes: 5 * MB,
      overBudget: png.blob.size > 5 * MB,
      gpsStripped: true,
      elapsedMs: performance.now() - t0,
      mode: comp.mode,
      notes,
    };
  }

  // 3. Metadata policy.
  const exif =
    s.delivery.format === "jpeg"
      ? buildExif({ telemetry: item.telemetry, stripGps: s.delivery.sanitize, stripSerials: s.delivery.sanitize })
      : null;

  // 3b. [BETA] The original's HDR gain map, moved through the same crop / fill / rotation.
  const gainMap =
    s.delivery.format === "jpeg" && item.hasGainMap && labEnabled(s, "gainMap") ? await framedGainMap(item, s, comp) : null;

  // 4. Binary-search the quality ceiling.
  setJob({ label: "Encoding sRGB", progress: 0.45, steps: [] });
  const maxBytes = effectiveMaxBytes(s, p);
  const res = await optimize(comp.image, {
    format: s.delivery.format,
    maxBytes: maxBytes - (gainMap ? gainMapBytes(gainMap) : 0),
    sharpen: s.delivery.sharpenOutput,
    dither: s.delivery.dither,
    exif,
    onStep: (step) =>
      store.set((st) => ({
        job: { ...st.job, steps: [...st.job.steps, step], progress: Math.min(0.95, st.job.progress + 0.07) },
      })),
  });

  const blob = gainMap ? new Blob([embedGainMap(await res.blob.arrayBuffer(), gainMap)], { type: "image/jpeg" }) : res.blob;

  const notes: string[] = [];
  if (gainMap) notes.push("[BETA] HDR gain map kept: highlights glow on HDR screens");
  else if (item.hasGainMap && labEnabled(s, "gainMap")) notes.push("HDR gain map not carried over (JPEG only, or nothing left to boost)");
  if (item.telemetry?.wideGamut) notes.push(`${item.telemetry.colorSpace ?? "Wide gamut"} → sRGB IEC61966-2.1`);
  if (s.delivery.sanitize && item.telemetry?.gps) notes.push("GPS coordinates removed");
  if (s.delivery.sanitize && item.telemetry?.serials.length) notes.push(`${item.telemetry.serials.length} serial number(s) removed`);
  if (s.delivery.format === "webp") notes.push("WebP exported without EXIF");
  if (res.overBudget) notes.push("Even the quality floor exceeds the target — raise the MB budget");

  return {
    id: uid(),
    itemId: item.id,
    kind: "image",
    url: URL.createObjectURL(blob),
    blob,
    fileName: outName(item, s, p, s.delivery.format === "jpeg" ? "jpg" : "webp"),
    bytes: blob.size,
    originalBytes: item.bytes,
    width: comp.image.width,
    height: comp.image.height,
    format: s.delivery.format,
    quality: res.quality,
    ssim: res.ssim,
    steps: res.steps,
    encoder: res.encoder,
    resample: comp.resample,
    platformId: p.id,
    maxBytes,
    overBudget: res.overBudget,
    gpsStripped: s.delivery.sanitize,
    elapsedMs: performance.now() - t0,
    mode: comp.mode,
    notes,
    hdr: gainMap ? "gainmap" : undefined,
  };
}

/** Null when the file has no usable map; a gain-map problem never fails the photo export. */
async function framedGainMap(item: MediaItem, s: StudioState, comp: Composition) {
  try {
    const gm = await extractGainMap(item.file);
    const map = gm && composeGainMap(gm, comp, { straighten: gateParams(item.params, s).straighten });
    return map ? await encodeGainMap(map) : null;
  } catch (err) {
    console.warn("[KROMA] gain map skipped:", err);
    return null;
  }
}

async function exportVideoItem(item: MediaItem, s: StudioState, p: PlatformSpec): Promise<ExportResult> {
  const engine = getEngine();
  if (!engine) throw new Error("Engine not ready");
  const t0 = performance.now();
  const { exportVideo, mtAvailable } = await import("@/engine/videoEngine");
  // Bake the colour grade into a 33³ LUT so ffmpeg reproduces it frame-exact.
  const prev = s.params;
  engine.setParams(gateParams(item.params, s));
  const cube = writeCube(engine.bakeLut(33));
  engine.setParams(prev);
  if (item.source instanceof HTMLVideoElement) item.source.pause(); // the preview competes with the encoder for CPU
  const plan = videoPlanFor(s.delivery, item, mtAvailable());
  const frame = plan.frame ? { ...plan.frame, mode: s.delivery.fillMode } : undefined;
  const out = await exportVideo(item.file, {
    lutCube: cube,
    sanitize: s.delivery.sanitize,
    sharpen: item.params.sharpen,
    vignette: item.params.vignette,
    grain: item.params.grain,
    frame,
    shortEdge: plan.shortEdge,
    fpsCap: plan.fpsCap,
    codec: plan.codec,
    crf: plan.crf,
    maxrateMbps: plan.maxrateMbps,
    targetMB: targetMB(s.delivery),
    hdr: plan.hdr,
    cfr60: plan.cfr60,
    outputSharpen: plan.outputSharpen,
    dither: plan.dither,
    onProgress: (ratio, label) => setJob({ progress: 0.05 + ratio * 0.93, label }),
  });
  const { probe } = out;
  const notes = [
    `Source ${probe.width ?? "?"}×${probe.height ?? "?"} @ ${probe.fps ?? "?"}fps ${probe.codec ?? ""}`.trim(),
    out.summary,
    ...plan.notes,
  ];
  if (s.delivery.sanitize) notes.push("Container metadata (incl. location) stripped");
  return {
    ...videoResult(item, out.blob, outName(item, s, p, "mp4"), t0),
    width: out.width,
    height: out.height,
    quality: plan.crf,
    encoder: plan.codec === "hevc" ? "ffmpeg.wasm libx265" : "ffmpeg.wasm libx264",
    resample: "Lanczos · lut3d tetrahedral",
    platformId: p.id,
    gpsStripped: s.delivery.sanitize,
    mode: frame ? frame.mode : "fit",
    notes,
    hdr: out.hdr,
  };
}

/** The fields every MP4 result shares. */
function videoResult(item: MediaItem, blob: Blob, fileName: string, t0: number) {
  return {
    id: uid(),
    itemId: item.id,
    kind: "video" as const,
    url: URL.createObjectURL(blob),
    blob,
    fileName,
    bytes: blob.size,
    originalBytes: item.bytes,
    format: "mp4" as const,
    ssim: null,
    steps: [],
    maxBytes: 0,
    overBudget: false,
    elapsedMs: performance.now() - t0,
  };
}

/** Photo → 6 s, 1080×1920, 60 fps MP4 for stories that will carry music. */
async function exportStoryItem(item: MediaItem, s: StudioState): Promise<ExportResult> {
  const t0 = performance.now();
  const p = resolvePlatform("ig-story", true); // always the exact 1080×1920 frame
  const comp = await renderPhoto(item, s, p);
  const img = s.delivery.sharpenOutput ? outputSharpen(comp.image) : comp.image;
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(img, 0, 0);
  const still = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("PNG encode failed"))), "image/png"));
  const { renderStoryVideo } = await import("@/engine/storyVideo");
  const out = await renderStoryVideo(still, {
    motion: s.delivery.storyMotion,
    dither: s.delivery.dither,
    onProgress: (ratio, label) => setJob({ progress: 0.2 + ratio * 0.78, label }),
  });
  return {
    ...videoResult(item, out.blob, outName(item, s, p, "mp4").replace(/_Story\.mp4$/, "_MusicStory.mp4"), t0),
    width: img.width,
    height: img.height,
    quality: 16,
    encoder: "ffmpeg.wasm libx264",
    resample: comp.resample,
    platformId: p.id,
    gpsStripped: true,
    mode: comp.mode,
    notes: [out.summary, "Add the music in Instagram after picking this video"],
    story: true,
  };
}

async function exportOne(item: MediaItem): Promise<ExportResult> {
  const s = store.get();
  const p = deliveryPlatform(s, item);
  return item.kind === "video" ? exportVideoItem(item, s, p) : exportImage(item, s, p);
}

function restoreActiveSource() {
  const engine = getEngine();
  const a = activeItem(store.get());
  if (engine && a?.source) {
    const s = store.get();
    engine.setSource(a.source, a.width, a.height);
    engine.setBrushMask(brushMaskFor(a.id, s));
    engine.setParams(gateParams(s.params, s));
    engine.render();
  }
}

export const exportActive = () => runExport(exportOne);

/** "Export as Story Video": the active photo as a music-ready 60 fps MP4. */
export async function exportStoryVideo() {
  if (activeItem(store.get())?.kind === "video") return flagInvalid("Story Video is for photos: export this clip normally");
  return runExport((item) => exportStoryItem(item, store.get()));
}

async function runExport(work: (item: MediaItem) => Promise<ExportResult>) {
  const s = store.get();
  if (s.job.status === "working") return;
  const item = activeItem(s);
  if (!item) return flagInvalid("Import a photo or video first");
  commitParams();
  setJob({ status: "working", label: "Preparing", progress: 0.02, steps: [], batch: null });
  try {
    const fresh = activeItem(store.get())!;
    const r = await work(fresh);
    store.set((st) => ({ lastExport: r, exports: [r, ...st.exports].slice(0, 24) }));
    patchItem(item.id, { exportedAt: Date.now() });
    setJob({ status: "done", label: "Exported", progress: 1 });
    downloadBlob(r.blob, r.fileName);
    notify.success(`${r.fileName} · ${(r.bytes / MB).toFixed(2)} MB`);
  } catch (err) {
    setJob({ status: "error", label: "Failed", progress: 0 });
    flagInvalid(err instanceof Error ? err.message : "Export failed");
  } finally {
    restoreActiveSource();
    setTimeout(() => {
      if (store.get().job.status !== "working") setJob({ status: "idle" });
    }, 2600);
  }
}

/**
 * Batch delivery. Exports the selection (or every ready frame) with each frame's
 * own grade, then hands back one .zip (STORE — JPEG/MP4 are already compressed)
 * or individual downloads when zipping is switched off.
 */
export async function exportBatch(scope: "selected" | "all" = "all") {
  const s = store.get();
  if (s.job.status === "working") return;
  commitParams();
  const st0 = store.get();
  const pool = st0.items.filter((i) => i.status === "ready");
  const ready = scope === "selected" && st0.selectedIds.length ? pool.filter((i) => st0.selectedIds.includes(i.id)) : pool;
  if (!ready.length) return flagInvalid("Nothing to export yet");
  const zipIt = st0.zipBatch && ready.length > 1;
  setJob({ status: "working", label: "Batch", progress: 0, steps: [], batch: { done: 0, total: ready.length } });
  const results: ExportResult[] = [];
  for (const [i, item] of ready.entries()) {
    try {
      setJob({ label: `Encoding ${i + 1}/${ready.length}`, batch: { done: i, total: ready.length }, steps: [] });
      const r = await exportOne(item);
      store.set((st) => ({ lastExport: r, exports: [r, ...st.exports].slice(0, 24) }));
      patchItem(item.id, { exportedAt: Date.now() });
      results.push(r);
      if (!zipIt) {
        downloadBlob(r.blob, r.fileName);
        await new Promise((res) => setTimeout(res, 350)); // let the browser queue downloads
      }
    } catch (err) {
      notify.error(`${item.name}: ${err instanceof Error ? err.message : "failed"}`);
    }
  }
  restoreActiveSource();
  if (zipIt && results.length) {
    setJob({ label: "Packing .zip", progress: 0.98 });
    const zip = await zipResults(results.map((r) => ({ name: r.fileName, blob: r.blob })));
    downloadBlob(zip, `KROMA_batch_${stamp()}.zip`);
  }
  const ok = results.length;
  setJob({ status: "done", label: "Exported", progress: 1, batch: { done: ok, total: ready.length } });
  if (ok) store.set((st) => ({ confettiPulse: st.confettiPulse + 1 }));
  notify.success(`Batch complete — ${ok}/${ready.length} delivered${zipIt && ok ? " as .zip" : ""}`);
  setTimeout(() => {
    if (store.get().job.status !== "working") setJob({ status: "idle", batch: null });
  }, 3200);
}

export function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Zip without recompressing (STORE): delivery files are already entropy-coded. */
export async function zipResults(files: { name: string; blob: Blob }[]) {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  const used = new Set<string>();
  for (const f of files) {
    let name = f.name;
    for (let n = 2; used.has(name); n++) name = f.name.replace(/(\.[^.]+)$/, `_${n}$1`);
    used.add(name);
    zip.file(name, f.blob, { binary: true });
  }
  return zip.generateAsync({ type: "blob", compression: "STORE", mimeType: "application/zip" });
}

export async function copyImageToClipboard(r: ExportResult) {
  try {
    if (r.kind !== "image") throw new Error("Only stills can be copied");
    // The async clipboard only guarantees image/png; we transcode losslessly.
    const bmp = await createImageBitmap(r.blob);
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext("2d")!.drawImage(bmp, 0, 0);
    const png = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    notify.success("Copied to clipboard — paste into Instagram Web");
  } catch (err) {
    notify.error(err instanceof Error ? `Clipboard: ${err.message}` : "Clipboard unavailable");
  }
}
