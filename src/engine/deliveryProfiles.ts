/**
 * KROMA // LABS — HandBrake-style delivery profiles.
 *
 * Every platform gets two philosophies, TikTok and Instagram a third:
 *   SWEET SPOT // ANTI-CRUSH  exact native size, 60 fps, sRGB / BT.709, sane bitrate
 *                             ceiling → the platform's re-encoder has nothing to resize.
 *   MAX CEILING // NATIVE     the largest file the platform *accepts* (4K60, 4096 px…).
 *   HDR MASTER // 10-BIT HLG  HEVC Main10 BT.2020, only for footage that was shot in HDR;
 *                             an SDR clip stays SDR (there is nothing to expand).
 *
 * Platform facts (researched Dec 2026, see CHANGELOG 1.2.0):
 *   - Instagram stores photos at 1080 px wide; 3:4 in-app since 2025; video is
 *     re-encoded and served by popularity → exact 1080p60 is the safest master.
 *   - TikTok accepts up to 4K 60 fps (H.264 or HEVC); photo mode serves ≤1080p.
 *     "Allow high-quality uploads" lives under Post → More options.
 *   - X serves photos up to 4096×4096 (≤5 MB); video 1080p60 for everyone.
 *
 * Pure module: no DOM, unit-testable.
 */
import type { VideoMeta } from "./mp4Probe";
import { MB, type PlatformId, type PlatformSpec } from "./smartCompressor";

export type Philosophy = "sweet" | "max" | "hdr";
export type DeliveryFamily = "tiktok" | "instagram" | "x";
/** "auto" = what the profile says; the rest are HandBrake-style overrides (short edge). */
export type ResOverride = "auto" | "orig" | "2160" | "1440" | "1080";
export type FpsOverride = "auto" | "orig" | "60" | "30";
export type VideoCodec = "h264" | "hevc";

export interface DeliveryOverride {
  res: ResOverride;
  fps: FpsOverride;
  /** null = profile CRF. */
  crf: number | null;
  /** HEVC needs the multi-threaded encoder (`mtAvailable()`); without it plans fall back to H.264. */
  codec: VideoCodec;
}

export const DEFAULT_OVERRIDE: DeliveryOverride = { res: "auto", fps: "auto", crf: null, codec: "h264" };

export interface DeliveryProfile {
  id: string;
  family: DeliveryFamily;
  philosophy: Philosophy;
  name: string;
  /** Photo short-edge (framed surfaces) or long edge (fit surfaces like X). */
  photoEdge: number;
  photoMaxMB: number;
  video: { shortEdge: number; fps: 60 | 30; crf: number; maxrateMbps: number; codec: VideoCodec };
  colour: string;
  why: string;
  caveat?: string;
  checklist: string[];
}

export const PHILOSOPHY_LABEL: Record<Philosophy, string> = {
  sweet: "SWEET SPOT // ANTI-CRUSH",
  max: "MAX CEILING // NATIVE",
  hdr: "HDR MASTER // 10-BIT HLG",
};

export const FAMILY_LABEL: Record<DeliveryFamily, string> = { tiktok: "TikTok", instagram: "Instagram", x: "X" };

export const PROFILES: DeliveryProfile[] = [
  {
    id: "tiktok-sweet",
    family: "tiktok",
    philosophy: "sweet",
    name: "TikTok 1080p60 High-Bitrate",
    photoEdge: 1080,
    photoMaxMB: 8,
    video: { shortEdge: 1080, fps: 60, crf: 17, maxrateMbps: 20, codec: "h264" },
    colour: "sRGB · BT.709",
    why: "A clean 1080×1920 at ~20 Mb/s plays at native size on every phone and gives TikTok's re-encoder the least to destroy.",
    checklist: ["Allow high-quality uploads — Post screen → More options", "Upload on Wi-Fi (cellular uploads can be downsampled)", "Keep text inside the safe zone"],
  },
  {
    id: "tiktok-max",
    family: "tiktok",
    philosophy: "max",
    name: "TikTok 4K 60fps Master",
    photoEdge: 1080,
    photoMaxMB: 20,
    video: { shortEdge: 2160, fps: 60, crf: 16, maxrateMbps: 60, codec: "h264" },
    colour: "sRGB · BT.709",
    why: "2160×3840 60 fps H.264 High@5.2 — the largest master TikTok accepts. Best for creators whose videos get pushed to 2K/4K playback.",
    caveat: "TikTok decides what it serves; photo mode stays ≤1080p, so photos keep the 1080 frame.",
    checklist: ["Allow high-quality uploads — Post screen → More options", "Upload from TikTok Studio (web) for 4K", "Keep text inside the safe zone"],
  },
  {
    id: "tiktok-hdr",
    family: "tiktok",
    philosophy: "hdr",
    name: "TikTok 4K 60fps HDR Master",
    photoEdge: 1080,
    photoMaxMB: 8,
    video: { shortEdge: 2160, fps: 60, crf: 18, maxrateMbps: 60, codec: "hevc" },
    colour: "HLG · BT.2020 10-bit",
    why: "2160×3840 60 fps HEVC Main10 HLG — what an iPhone shoots, kept in 10 bits so highlights keep glowing on HDR screens.",
    caveat: "Needs HDR footage and a long encode; SDR clips stay SDR. TikTok decides who gets the HDR stream.",
    checklist: ["Allow high-quality uploads — Post screen → More options", "Upload on Wi-Fi", "Upload from the phone app and check for the HDR look before posting"],
  },
  {
    id: "ig-sweet",
    family: "instagram",
    philosophy: "sweet",
    name: "IG Anti-Crush 1080p60 / Story",
    photoEdge: 1080,
    photoMaxMB: 2.2,
    video: { shortEdge: 1080, fps: 60, crf: 18, maxrateMbps: 16, codec: "h264" },
    colour: "sRGB IEC61966-2.1 · BT.709",
    why: "Instagram stores photos 1080 px wide. Delivering exactly 1080×1920 / 1080×1350 in sRGB means IG's resizer never touches your pixels.",
    checklist: ["Settings → Data usage and media quality → Upload at highest quality", "Upload on Wi-Fi", "Post from the app (not a scheduler) for 3:4 / HDR"],
  },
  {
    id: "ig-max",
    family: "instagram",
    philosophy: "max",
    name: "IG Force High-Res",
    photoEdge: 1440,
    photoMaxMB: 8,
    video: { shortEdge: 2160, fps: 60, crf: 16, maxrateMbps: 50, codec: "h264" },
    colour: "sRGB · BT.709",
    why: "1440 px photos (Meta's API ceiling) and a 4K60 video master — for when you need the biggest file IG will accept.",
    caveat: "IG still serves photos at 1080 px and re-encodes 4K hard; see the warning below.",
    checklist: ["Settings → Data usage and media quality → Upload at highest quality", "Upload on Wi-Fi"],
  },
  {
    id: "ig-hdr",
    family: "instagram",
    philosophy: "hdr",
    name: "IG Reels 2K / 1080p 60fps HDR",
    photoEdge: 1080,
    photoMaxMB: 2.2,
    video: { shortEdge: 1440, fps: 60, crf: 18, maxrateMbps: 30, codec: "hevc" },
    colour: "HLG · BT.2020 10-bit",
    why: "1440×2560 (or 1080×1920) 60 fps HEVC Main10 HLG: enough pixels for Reels without triggering the 4K downscale, highlights intact.",
    caveat: "Needs HDR footage; SDR clips stay SDR. Viewers on SDR screens get Instagram's own tone-map.",
    checklist: ["Settings → Data usage and media quality → Upload at highest quality", "Upload on Wi-Fi", "Post from the iPhone app: web and schedulers drop HDR"],
  },
  {
    id: "x-sweet",
    family: "x",
    philosophy: "sweet",
    name: "X Clean 2K / 1080p60",
    photoEdge: 2048,
    photoMaxMB: 3,
    video: { shortEdge: 1080, fps: 60, crf: 18, maxrateMbps: 12, codec: "h264" },
    colour: "sRGB · BT.709",
    why: "2048 px long edge is what X shows in the timeline; staying well under 5 MB avoids its second-pass JPEG crunch.",
    checklist: ["Settings → Accessibility, display and languages → Data usage → High-quality image uploads"],
  },
  {
    id: "x-max",
    family: "x",
    philosophy: "max",
    name: "X 4K Photo / 1080p60 Video",
    photoEdge: 4096,
    photoMaxMB: 5,
    video: { shortEdge: 1080, fps: 60, crf: 16, maxrateMbps: 20, codec: "h264" },
    colour: "sRGB · BT.709",
    why: "X serves photos up to 4096×4096 (≤5 MB) on web & mobile; video is 1080p60 for everyone (4K is Premium-only).",
    checklist: ["Settings → Accessibility, display and languages → Data usage → High-quality image uploads", "Post from the web for untouched JPEG encoding"],
  },
];

export const familyOf = (id: PlatformId): DeliveryFamily => (id === "tiktok" ? "tiktok" : id === "x" ? "x" : "instagram");

export const profilesOf = (family: DeliveryFamily): DeliveryProfile[] => PROFILES.filter((p) => p.family === family);

/** X has no HDR profile: it falls back to the sweet spot. */
export const profileFor = (family: DeliveryFamily, philosophy: Philosophy): DeliveryProfile =>
  profilesOf(family).find((p) => p.philosophy === philosophy) ?? profilesOf(family)[0];

const RES_EDGE: Record<Exclude<ResOverride, "auto" | "orig">, number> = { "2160": 2160, "1440": 1440, "1080": 1080 };

export interface DeliveryState {
  platformId: PlatformId;
  philosophy: Philosophy;
  override: DeliveryOverride;
  /** HDR footage: keep 10-bit HLG, or tone-map to SDR. */
  hdr: "preserve" | "sdr";
  /** Strict 60 fps CFR + GOP 60 + AAC 320k. A 30 fps / source-fps override wins over it. */
  cfrLock: boolean;
  dither: boolean;
  sharpenOutput: boolean;
}

/**
 * Apply profile + override to a platform's base spec (photo path).
 * Framed surfaces scale so the short edge matches; fit surfaces (X) scale the long edge.
 */
export function resolvePhotoPlatform(base: PlatformSpec, d: DeliveryState, src?: { w: number; h: number }): PlatformSpec {
  const profile = profileFor(familyOf(base.id), d.philosophy);
  const ov = d.override.res;
  const out: PlatformSpec = { ...base, maxBytes: profile.photoMaxMB * MB };
  const label = (w: number, h: number) => `${base.aspectLabel.split(" · ")[0]} · ${w}×${h}`;

  if (base.frame || base.fitWidth) {
    let short: number;
    if (ov === "orig" && src) short = Math.min(src.w, src.h);
    else if (ov !== "auto" && ov !== "orig") short = RES_EDGE[ov];
    else short = profile.photoEdge;
    if (base.frame) {
      const f = base.frame;
      const s = short / Math.min(f.w, f.h);
      const w = Math.round((f.w * s) / 2) * 2;
      const h = Math.round((f.h * s) / 2) * 2;
      out.frame = { w, h };
      out.aspectLabel = label(w, h);
    } else if (base.fitWidth) {
      out.fitWidth = short;
      out.aspectLabel = `Native aspect · ${short}px wide`;
    }
  } else {
    let edge: number;
    if (ov === "orig" && src) edge = Math.max(src.w, src.h);
    else if (ov !== "auto" && ov !== "orig") edge = Math.round((RES_EDGE[ov] * 16) / 9);
    else edge = profile.photoEdge;
    out.longEdge = Math.min(edge, base.id === "x" ? 4096 : edge);
    out.aspectLabel = `Fit · ${out.longEdge}px long edge`;
  }
  return out;
}

export interface VideoPlan {
  /** Exact 9:16 frame for Story / Reels / TikTok; null = keep aspect, scale to `shortEdge`. */
  frame: { w: number; h: number } | null;
  shortEdge: number | null; // null = original
  fpsCap: number | null; // null = keep source cadence (≤60 still enforced for >61 fps sources)
  codec: VideoCodec;
  crf: number;
  maxrateMbps: number;
  /** Set when the user typed a target MB: ABR bitrate for the known duration. */
  bitrateKbps: number | null;
  level: string;
  /** What the file will really be, whatever the profile is called. */
  output: "hlg" | "sdr";
  pixFmt: "yuv420p" | "yuv420p10le";
  /** Pass straight to `exportVideo({ hdr })`; undefined for SDR sources. */
  hdr?: { input: "hlg" | "pq"; output: "hlg" | "sdr" };
  cfr60: boolean;
  /** Keyframe interval in frames, null = encoder default. */
  gop: number | null;
  outputSharpen: boolean;
  dither: boolean;
  /** Which core will run it (drives {@link estimateSeconds}). */
  mt: boolean;
  summary: string;
  /** Plain-language consequences worth showing next to the summary. */
  notes: string[];
}

/** `mtAvailable` comes from videoEngine's `mtAvailable()`; this module stays DOM-free. */
export function resolveVideoPlan(
  base: PlatformSpec,
  d: DeliveryState,
  targetMB: number | null,
  durationSec?: number,
  source?: VideoMeta | null,
  mtAvailable = false,
): VideoPlan {
  const profile = profileFor(familyOf(base.id), d.philosophy);
  const ov = d.override;
  const notes: string[] = [];

  const shortEdge = ov.res === "orig" ? null : ov.res === "auto" ? profile.video.shortEdge : RES_EDGE[ov.res];
  const framed = base.id === "tiktok" || base.id === "ig-story" || base.id === "ig-reels";
  const frame = framed && shortEdge ? { w: shortEdge, h: Math.round((shortEdge * 16) / 9 / 2) * 2 } : null;

  // Dynamic range: HLG only when profile, footage, user choice and encoder all agree.
  const input = source?.transfer === "hlg" || source?.transfer === "pq" ? source.transfer : null;
  const wantsHdr = profile.philosophy === "hdr";
  const hlg = wantsHdr && !!input && d.hdr === "preserve" && mtAvailable;
  const name = input === "pq" ? "PQ HDR" : "HLG HDR";
  if (hlg) {
    notes.push(`${name} kept: 10-bit HEVC Main10, HLG BT.2020`);
    if (input === "pq") notes.push("PQ is converted to HLG (the format phones share)");
    if (source?.dolbyVision) notes.push("Dolby Vision metadata is dropped; the HLG base layer carries the picture");
  } else if (input) {
    notes.push(`${name} source tone-mapped to SDR BT.709`);
    if (wantsHdr && d.hdr === "preserve") notes.push("10-bit HDR export isn't available in this browser (multi-threaded encoder blocked)");
  } else if (wantsHdr) {
    notes.push(source ? "SDR footage stays SDR: same size and cadence in H.264, no fake HDR" : "No HDR detected in this clip: exporting SDR H.264 at the same size");
  }

  const codec: VideoCodec = hlg ? "hevc" : mtAvailable ? ov.codec : "h264";
  if (!hlg && ov.codec === "hevc" && codec === "h264") notes.push("HEVC needs the multi-threaded encoder: using H.264");

  // Cadence: HDR is always 60 CFR; elsewhere an explicit 30 / source-fps override beats the lock.
  const fpsCap = hlg ? 60 : ov.fps === "orig" ? null : ov.fps === "auto" ? profile.video.fps : Number(ov.fps);
  const cfr60 = hlg || (d.cfrLock && fpsCap === 60);
  if (cfr60 && source?.fps && source.fps < 59) notes.push(`${+source.fps.toFixed(2)} fps footage: frames are repeated to reach a constant 60 fps (no motion is invented)`);

  const crf = ov.crf ?? profile.video.crf;
  const big = (shortEdge ?? (source ? Math.min(source.width, source.height) : 2160)) > 1440;
  const maxrateMbps = big ? Math.max(profile.video.maxrateMbps, 40) : Math.min(profile.video.maxrateMbps, wantsHdr ? (shortEdge === 1440 ? 30 : 20) : 25);
  const bitrateKbps = abrKbps(targetMB, durationSec, cfr60 ? 320 : 192);
  const level = codec === "hevc" ? (big ? "5.1" : shortEdge === 1440 ? "5" : "4.1") : big ? "5.2" : shortEdge === 1440 ? "5.1" : "4.2";
  const size = frame ? `${frame.w}×${frame.h}` : shortEdge ? `${shortEdge}p fit` : "original size";
  const rate = bitrateKbps ? `${(bitrateKbps / 1000).toFixed(1)} Mb/s ABR` : `CRF ${crf} · ≤${maxrateMbps} Mb/s`;
  const fps = cfr60 ? "60fps CFR" : fpsCap ? `${fpsCap}fps` : "source fps";
  const enc = codec === "hevc" ? (hlg ? "HEVC Main10" : "HEVC Main") : "H.264 High";
  return {
    frame, shortEdge, fpsCap, codec, crf, maxrateMbps, bitrateKbps, level,
    output: hlg ? "hlg" : "sdr",
    pixFmt: hlg ? "yuv420p10le" : "yuv420p",
    hdr: input ? { input, output: hlg ? "hlg" : "sdr" } : undefined,
    cfr60,
    gop: cfr60 ? 60 : null,
    outputSharpen: d.sharpenOutput,
    dither: d.dither,
    mt: mtAvailable,
    summary: `${size} · ${fps} · ${enc}@${level} · ${rate} · ${hlg ? "HLG BT.2020" : "BT.709"}`,
    notes,
  };
}

/** Video bitrate (kb/s) that lands a file of `targetMB` (minus the AAC track + 4% mux overhead). */
export function abrKbps(targetMB: number | null | undefined, durationSec: number | undefined, audioKbps = 192): number | null {
  if (!targetMB || !durationSec || durationSec <= 0) return null;
  return Math.max(300, Math.floor(((targetMB * 8 * 1024) / durationSec) * 0.96 - audioKbps));
}

/** IG + 4K → the anti-crush advisory fires (the IG HDR profile is 1440/1080, so it doesn't). */
export function igFourKRisk(platformId: PlatformId, d: DeliveryState): boolean {
  if (familyOf(platformId) !== "instagram") return false;
  if (d.override.res === "2160") return true;
  return d.override.res === "auto" && d.philosophy === "max";
}

export const IG_4K_WARNING =
  "⚠️ Instagram servers typically downscale 4K uploads aggressively with low-bitrate re-encoding, making Stories/Reels look softer than a native 1080p60 master. Switch to 'IG Anti-Crush 1080p60' for sharper results, or keep 4K?";

/**
 * Encoded frames per second, measured in Chrome on a 12-thread desktop, keyed
 * by short edge. Rough on purpose: it exists to warn about a ten-minute wait.
 */
const SPEED: Record<"hlg" | "hevc" | "h264" | "st", [edge: number, fps: number][]> = {
  hlg: [[1080, 9], [1440, 5], [2160, 2.8]],
  hevc: [[1080, 13], [1440, 8], [2160, 4]],
  h264: [[1080, 12], [1440, 7], [2160, 4]],
  st: [[1080, 4], [1440, 2.2], [2160, 1]],
};

/** Expected encode time for a clip of this length, in seconds. */
export function estimateSeconds(plan: VideoPlan, durationSec: number): number {
  const table = SPEED[!plan.mt ? "st" : plan.output === "hlg" ? "hlg" : plan.codec];
  const edge = plan.shortEdge ?? 2160;
  const speed = (table.find(([e]) => edge <= e) ?? table[table.length - 1])[1];
  const toneMap = plan.hdr && plan.output === "sdr" ? 0.6 : 1; // 10-bit decode + 65³ LUT
  return Math.round((durationSec * (plan.fpsCap ?? 60)) / (speed * toneMap));
}
