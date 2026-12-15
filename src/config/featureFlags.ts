/**
 * KROMA // LABS — feature-flag config for everyday creator tools.
 *
 * Stage lifecycle: WIP (cyan) → BETA (amber) → core (no tag).
 * - `stage` / `defaultEnabled` here are the shipped defaults.
 * - Users toggle features and "Promote to Core" in the 🧪 Labs drawer; those
 *   choices persist in localStorage (`kroma.labs.v1`) and override this file.
 * - Releasing a feature for everyone = set `stage: "core"` here.
 *
 * Every release should add 2–3 new WIP tools here (see CLAUDE.md).
 */
export type LabId = "magicPolish" | "halation" | "skinBrush" | "denoise" | "horizon";
export type LabStage = "core" | "beta" | "wip";

export interface LabFeature {
  id: LabId;
  name: string;
  stage: LabStage;
  defaultEnabled: boolean;
  summary: string;
  /** The real creator complaint this answers (r/Instagram, r/TikTok, r/Lightroom, r/iPhoneography). */
  pain: string;
  since: string;
}

export const LAB_FEATURES: LabFeature[] = [
  {
    id: "magicPolish",
    name: "Magic Polish",
    stage: "core",
    defaultEnabled: true,
    summary: "One slider: recovers highlights, lifts shadows, skin-safe colour and micro-contrast.",
    pain: "“Editing every photo takes forever — I just want it to look finished.”",
    since: "1.2.0",
  },
  {
    id: "halation",
    name: "CineStill Halation & Bloom",
    stage: "beta",
    defaultEnabled: true,
    summary: "Red-orange film halation and optical bloom around highlights (threshold, radius, intensity).",
    pain: "“Film presets look flat — no glow around lights like real 800T.”",
    since: "1.2.0",
  },
  {
    id: "skinBrush",
    name: "Spot Heal & Skin Smooth brush",
    stage: "wip",
    defaultEnabled: false,
    summary: "Paint on the canvas: heal blemishes or smooth skin while keeping pore texture.",
    pain: "“I need a whole second app just to remove one spot.”",
    since: "1.2.0",
  },
  {
    id: "denoise",
    name: "Night & Low-Light Denoise",
    stage: "wip",
    defaultEnabled: false,
    summary: "Edge-preserving luminance + chroma denoise at the sensor's native pixel pitch.",
    pain: "“Night shots turn into blocky mush after Instagram compresses them.”",
    since: "1.2.0",
  },
  {
    id: "horizon",
    name: "Auto-Horizon & Composition Grid",
    stage: "wip",
    defaultEnabled: false,
    summary: "Detects and levels tilted horizons; rule-of-thirds / golden-ratio overlays.",
    pain: "“Crooked horizons, and landscape shots get cropped badly.”",
    since: "1.2.0",
  },
];

export const labById = (id: LabId) => LAB_FEATURES.find((f) => f.id === id)!;
