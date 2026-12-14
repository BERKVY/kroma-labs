import { type GradeParams, mergeParams, type CurvePoint } from "./params";

export interface Preset {
  id: string;
  name: string;
  tag: string;
  builtIn?: boolean;
  params: GradeParams;
}

const curve = (...ys: number[]): CurvePoint[] =>
  [0, 0.25, 0.5, 0.75, 1].map((x, i) => ({ x, y: ys[i] }));

export const BUILT_IN_PRESETS: Preset[] = [
  {
    id: "ig-crisp-editorial",
    name: "IG Crisp Editorial",
    tag: "Feed · Punch",
    builtIn: true,
    params: mergeParams({
      exposure: 0.15,
      contrast: 18,
      highlights: -28,
      shadows: 22,
      whites: 12,
      blacks: -10,
      vibrance: 18,
      saturation: -4,
      clarity: 14,
      texture: 10,
      sharpen: 45,
      sharpenMask: 35,
      curves: {
        luma: curve(0.02, 0.23, 0.5, 0.78, 0.99),
        r: curve(0, 0.25, 0.5, 0.75, 1),
        g: curve(0, 0.25, 0.5, 0.75, 1),
        b: curve(0, 0.25, 0.5, 0.75, 1),
      },
    }),
  },
  {
    id: "portra-400-warm",
    name: "Portra 400 Warm",
    tag: "Film · Skin",
    builtIn: true,
    params: mergeParams({
      exposure: 0.2,
      contrast: -12,
      highlights: -35,
      shadows: 18,
      blacks: 14,
      temperature: 16,
      tint: 4,
      vibrance: -6,
      saturation: -10,
      grain: 22,
      grainSize: 30,
      hsl: {
        red: { h: 4, s: -8, l: 4 },
        orange: { h: -4, s: -6, l: 10 },
        yellow: { h: -10, s: -18, l: 0 },
        green: { h: -22, s: -30, l: -6 },
        aqua: { h: 0, s: -20, l: 0 },
        blue: { h: -8, s: -24, l: 6 },
        purple: { h: 0, s: -20, l: 0 },
        magenta: { h: 0, s: -10, l: 0 },
      },
      curves: {
        luma: curve(0.07, 0.27, 0.51, 0.74, 0.95),
        r: curve(0.02, 0.26, 0.52, 0.76, 1),
        g: curve(0, 0.25, 0.5, 0.75, 0.98),
        b: curve(0.04, 0.25, 0.48, 0.72, 0.94),
      },
    }),
  },
  {
    id: "cinestill-night",
    name: "Cinestill Night",
    tag: "Tungsten · Halation",
    builtIn: true,
    params: mergeParams({
      exposure: -0.1,
      contrast: 22,
      highlights: -20,
      shadows: -8,
      blacks: -6,
      temperature: -22,
      tint: 10,
      vibrance: 20,
      clarity: -8,
      dehaze: 8,
      vignette: -24,
      grain: 30,
      grainSize: 40,
      hsl: {
        red: { h: 6, s: 22, l: 4 },
        orange: { h: -6, s: 10, l: 8 },
        yellow: { h: -14, s: -10, l: 0 },
        green: { h: 30, s: -30, l: -10 },
        aqua: { h: 10, s: 10, l: -6 },
        blue: { h: -6, s: 16, l: -10 },
        purple: { h: 0, s: 0, l: 0 },
        magenta: { h: -10, s: 10, l: 0 },
      },
      curves: {
        luma: curve(0.03, 0.22, 0.5, 0.79, 0.98),
        r: curve(0.02, 0.26, 0.52, 0.77, 1),
        g: curve(0, 0.24, 0.49, 0.75, 0.99),
        b: curve(0.07, 0.28, 0.5, 0.72, 0.95),
      },
    }),
  },
  {
    id: "clean-monochrome",
    name: "Clean Monochrome",
    tag: "B&W · Silver",
    builtIn: true,
    params: mergeParams({
      contrast: 24,
      highlights: -18,
      shadows: 12,
      whites: 10,
      blacks: -14,
      saturation: -100,
      clarity: 18,
      texture: 12,
      grain: 14,
      grainSize: 20,
      hsl: {
        red: { h: 0, s: 0, l: 12 },
        orange: { h: 0, s: 0, l: 18 },
        yellow: { h: 0, s: 0, l: 6 },
        green: { h: 0, s: 0, l: -10 },
        aqua: { h: 0, s: 0, l: -8 },
        blue: { h: 0, s: 0, l: -22 },
        purple: { h: 0, s: 0, l: 0 },
        magenta: { h: 0, s: 0, l: 0 },
      },
      curves: {
        luma: curve(0.03, 0.22, 0.5, 0.8, 0.98),
        r: curve(0, 0.25, 0.5, 0.75, 1),
        g: curve(0, 0.25, 0.5, 0.75, 1),
        b: curve(0, 0.25, 0.5, 0.75, 1),
      },
    }),
  },
  {
    id: "teal-tungsten",
    name: "Teal & Tungsten",
    tag: "Cinema · Split",
    builtIn: true,
    params: mergeParams({
      contrast: 16,
      highlights: -24,
      shadows: 10,
      temperature: 6,
      vibrance: 14,
      saturation: -6,
      clarity: 6,
      vignette: -14,
      hsl: {
        red: { h: 6, s: 0, l: 0 },
        orange: { h: 4, s: 12, l: 6 },
        yellow: { h: -18, s: -20, l: 0 },
        green: { h: 40, s: -36, l: -10 },
        aqua: { h: -10, s: 18, l: -8 },
        blue: { h: -18, s: 12, l: -12 },
        purple: { h: -30, s: -20, l: 0 },
        magenta: { h: 0, s: -20, l: 0 },
      },
      curves: {
        luma: curve(0.02, 0.23, 0.5, 0.77, 0.98),
        r: curve(0, 0.22, 0.5, 0.78, 1),
        g: curve(0.01, 0.25, 0.5, 0.75, 0.99),
        b: curve(0.08, 0.3, 0.5, 0.71, 0.92),
      },
    }),
  },
  {
    id: "alabaster-minimal",
    name: "Alabaster Minimal",
    tag: "Airy · Matte",
    builtIn: true,
    params: mergeParams({
      exposure: 0.45,
      contrast: -20,
      highlights: -40,
      shadows: 30,
      whites: -6,
      blacks: 22,
      temperature: 4,
      vibrance: -10,
      saturation: -22,
      clarity: -6,
      dehaze: -6,
      curves: {
        luma: curve(0.1, 0.3, 0.54, 0.77, 0.96),
        r: curve(0, 0.25, 0.5, 0.75, 1),
        g: curve(0, 0.25, 0.5, 0.75, 1),
        b: curve(0.02, 0.26, 0.5, 0.74, 0.98),
      },
    }),
  },
];

const STORAGE_KEY = "kroma.presets.v1";
const FAV_KEY = "kroma.favorites.v1";

export function loadCustomPresets(): Preset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]") as Preset[];
    return raw.map((p) => ({ ...p, builtIn: false, params: mergeParams(p.params) }));
  } catch {
    return [];
  }
}

export function saveCustomPresets(presets: Preset[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(presets.filter((p) => !p.builtIn)));
}

export function loadFavorites(): string[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(FAV_KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveFavorites(ids: string[]) {
  localStorage.setItem(FAV_KEY, JSON.stringify(ids));
}

/** Serialise presets as a portable `.kroma.json` bundle. */
export function exportPresetsJson(presets: Preset[]): Blob {
  const payload = {
    format: "kroma-labs/presets",
    version: 1,
    exportedAt: new Date().toISOString(),
    presets: presets.map(({ id, name, tag, params }) => ({ id, name, tag, params })),
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
}

export function parsePresetsJson(text: string): Preset[] {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data?.presets;
  if (!Array.isArray(list)) throw new Error("Not a KROMA preset bundle");
  return list.map((p: Partial<Preset>, i: number) => ({
    id: `custom-${Date.now().toString(36)}-${i}`,
    name: String(p.name || `Imported ${i + 1}`).slice(0, 48),
    tag: String(p.tag || "Imported").slice(0, 32),
    builtIn: false,
    params: mergeParams(p.params),
  }));
}
