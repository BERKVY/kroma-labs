// KROMA // LABS — grade parameter model.
// Every value is non-destructive: the source pixels never change, only the
// uniforms we feed the WebGL pipeline.

export type CurveChannel = "luma" | "r" | "g" | "b";
export type CurvePoint = { x: number; y: number };
export type CurveSet = Record<CurveChannel, CurvePoint[]>;

export const HSL_CHANNELS = [
  { key: "red", label: "Red", hue: 0, swatch: "#ef4444" },
  { key: "orange", label: "Orange", hue: 30, swatch: "#f97316" },
  { key: "yellow", label: "Yellow", hue: 58, swatch: "#eab308" },
  { key: "green", label: "Green", hue: 120, swatch: "#22c55e" },
  { key: "aqua", label: "Aqua", hue: 180, swatch: "#06b6d4" },
  { key: "blue", label: "Blue", hue: 222, swatch: "#3b82f6" },
  { key: "purple", label: "Purple", hue: 270, swatch: "#a855f7" },
  { key: "magenta", label: "Magenta", hue: 315, swatch: "#ec4899" },
] as const;

export type HslKey = (typeof HSL_CHANNELS)[number]["key"];
export type HslBand = { h: number; s: number; l: number }; // each -100..100
export type HslMixer = Record<HslKey, HslBand>;

export interface GradeParams {
  // Light
  exposure: number; // -5..5 EV
  contrast: number; // -100..100
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  // Color
  temperature: number; // -100..100
  tint: number;
  vibrance: number;
  saturation: number;
  hsl: HslMixer;
  // Tone curve
  curves: CurveSet;
  // LUT
  lutMix: number; // 0..100
  // Detail & optics
  sharpen: number; // 0..150
  sharpenMask: number; // 0..100 — edge-only masking threshold
  clarity: number; // -100..100
  texture: number; // -100..100
  dehaze: number; // -100..100
  vignette: number; // -100..100
  grain: number; // 0..100
  grainSize: number; // 1..100
  // Labs
  polish: number; // 0..100 — Magic Polish (content-aware one-knob enhance)
  halation: number; // 0..100 — CineStill-style halation + bloom intensity
  halationThreshold: number; // 0..100 — bright-pass luma threshold
  halationRadius: number; // 0..100 — glow spread (relative to image size)
  denoise: number; // 0..100 — night / low-light denoise
  straighten: number; // -20..20 degrees, auto crop-to-fill
  skinSmooth: number; // 0..100 — strength of the painted skin-smooth mask (R)
  heal: number; // 0..100 — strength of the painted spot-heal mask (G)
  castFix: number; // 0..100 — neutralise the measured light cast
  neonTame: number; // 0..100 — compress clipped, saturated LED light
}

export const IDENTITY_CURVE: CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 0.25, y: 0.25 },
  { x: 0.5, y: 0.5 },
  { x: 0.75, y: 0.75 },
  { x: 1, y: 1 },
];

export const neutralHsl = (): HslMixer =>
  Object.fromEntries(HSL_CHANNELS.map((c) => [c.key, { h: 0, s: 0, l: 0 }])) as HslMixer;

export const neutralCurves = (): CurveSet => ({
  luma: IDENTITY_CURVE.map((p) => ({ ...p })),
  r: IDENTITY_CURVE.map((p) => ({ ...p })),
  g: IDENTITY_CURVE.map((p) => ({ ...p })),
  b: IDENTITY_CURVE.map((p) => ({ ...p })),
});

export const defaultParams = (): GradeParams => ({
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
  hsl: neutralHsl(),
  curves: neutralCurves(),
  lutMix: 100,
  sharpen: 0,
  sharpenMask: 0,
  clarity: 0,
  texture: 0,
  dehaze: 0,
  vignette: 0,
  grain: 0,
  grainSize: 25,
  polish: 0,
  halation: 0,
  halationThreshold: 72,
  halationRadius: 40,
  denoise: 0,
  straighten: 0,
  skinSmooth: 50,
  heal: 100,
  castFix: 0,
  neonTame: 0,
});

/** Labs feature → the params it owns (reset these when a feature is toggled off). */
export const LAB_PARAM_KEYS = {
  magicPolish: ["polish"],
  halation: ["halation", "halationThreshold", "halationRadius"],
  denoise: ["denoise"],
  skinBrush: ["skinSmooth", "heal"],
  horizon: ["straighten"],
  castFix: ["castFix"],
  neonTame: ["neonTame"],
  gainMap: [], // export-only: no grade params
} as const satisfies Record<string, readonly (keyof GradeParams)[]>;

export type LabFeature = keyof typeof LAB_PARAM_KEYS;

export type ScalarKey = {
  [K in keyof GradeParams]: GradeParams[K] extends number ? K : never;
}[keyof GradeParams];

export interface SliderSpec {
  key: ScalarKey;
  label: string;
  min: number;
  max: number;
  step: number;
  /** Format the readout. */
  fmt?: (v: number) => string;
}

const signed = (v: number) => (v > 0 ? `+${v.toFixed(0)}` : v.toFixed(0));
const ev = (v: number) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2));

export const LIGHT_SLIDERS: SliderSpec[] = [
  { key: "exposure", label: "Exposure", min: -5, max: 5, step: 0.01, fmt: ev },
  { key: "contrast", label: "Contrast", min: -100, max: 100, step: 1, fmt: signed },
  { key: "highlights", label: "Highlights", min: -100, max: 100, step: 1, fmt: signed },
  { key: "shadows", label: "Shadows", min: -100, max: 100, step: 1, fmt: signed },
  { key: "whites", label: "Whites", min: -100, max: 100, step: 1, fmt: signed },
  { key: "blacks", label: "Blacks", min: -100, max: 100, step: 1, fmt: signed },
];

export const COLOR_SLIDERS: SliderSpec[] = [
  { key: "temperature", label: "Temperature", min: -100, max: 100, step: 1, fmt: signed },
  { key: "tint", label: "Tint", min: -100, max: 100, step: 1, fmt: signed },
  { key: "vibrance", label: "Vibrance", min: -100, max: 100, step: 1, fmt: signed },
  { key: "saturation", label: "Saturation", min: -100, max: 100, step: 1, fmt: signed },
];

export const DETAIL_SLIDERS: SliderSpec[] = [
  { key: "sharpen", label: "Sharpening", min: 0, max: 150, step: 1 },
  { key: "sharpenMask", label: "Edge Masking", min: 0, max: 100, step: 1 },
  { key: "clarity", label: "Clarity", min: -100, max: 100, step: 1, fmt: signed },
  { key: "texture", label: "Texture", min: -100, max: 100, step: 1, fmt: signed },
  { key: "dehaze", label: "Dehaze", min: -100, max: 100, step: 1, fmt: signed },
];

export const OPTICS_SLIDERS: SliderSpec[] = [
  { key: "vignette", label: "Vignette", min: -100, max: 100, step: 1, fmt: signed },
  { key: "grain", label: "Film Grain", min: 0, max: 100, step: 1 },
  { key: "grainSize", label: "Grain Size", min: 1, max: 100, step: 1 },
];

const deg = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}°`;

export const LAB_SLIDERS: Record<LabFeature, SliderSpec[]> = {
  magicPolish: [{ key: "polish", label: "Magic Polish", min: 0, max: 100, step: 1 }],
  halation: [
    { key: "halation", label: "Halation", min: 0, max: 100, step: 1 },
    { key: "halationThreshold", label: "Threshold", min: 0, max: 100, step: 1 },
    { key: "halationRadius", label: "Radius", min: 0, max: 100, step: 1 },
  ],
  denoise: [{ key: "denoise", label: "Night Denoise", min: 0, max: 100, step: 1 }],
  skinBrush: [
    { key: "skinSmooth", label: "Skin Smooth", min: 0, max: 100, step: 1 },
    { key: "heal", label: "Spot Heal", min: 0, max: 100, step: 1 },
  ],
  horizon: [{ key: "straighten", label: "Straighten", min: -20, max: 20, step: 0.1, fmt: deg }],
  castFix: [{ key: "castFix", label: "Cast Fix", min: 0, max: 100, step: 1 }],
  neonTame: [{ key: "neonTame", label: "Neon Tamer", min: 0, max: 100, step: 1 }],
  gainMap: [],
};

/** Deep clone that tolerates partial preset payloads (e.g. imported JSON). */
export function mergeParams(partial: Partial<GradeParams> | undefined): GradeParams {
  const base = defaultParams();
  if (!partial) return base;
  const out: GradeParams = { ...base, ...partial, hsl: neutralHsl(), curves: neutralCurves() };
  for (const c of HSL_CHANNELS) {
    const band = partial.hsl?.[c.key];
    if (band) out.hsl[c.key] = { h: +band.h || 0, s: +band.s || 0, l: +band.l || 0 };
  }
  for (const ch of ["luma", "r", "g", "b"] as CurveChannel[]) {
    const pts = partial.curves?.[ch];
    if (Array.isArray(pts) && pts.length >= 2) {
      out.curves[ch] = pts
        .map((p) => ({ x: clamp01(+p.x), y: clamp01(+p.y) }))
        .sort((a, b) => a.x - b.x);
    }
  }
  for (const k of Object.keys(base) as (keyof GradeParams)[]) {
    if (typeof base[k] === "number" && typeof out[k] !== "number") {
      (out as unknown as Record<string, unknown>)[k] = base[k];
    }
  }
  return out;
}

export function isNeutral(p: GradeParams): boolean {
  return JSON.stringify(p) === JSON.stringify(defaultParams());
}

export const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
