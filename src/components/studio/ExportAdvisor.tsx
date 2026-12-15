"use client";

/**
 * HandBrake-style export & compression advisor.
 * Family → philosophy (Sweet Spot, Max Ceiling, HDR) → live spec + advisories,
 * with a manual override drawer (resolution, fps, codec, CRF, exact MB).
 */
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, Gauge, RotateCcw, SlidersHorizontal, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  DEFAULT_OVERRIDE,
  FAMILY_LABEL,
  IG_4K_WARNING,
  estimateSeconds,
  PHILOSOPHY_LABEL,
  familyOf,
  igFourKRisk,
  profileFor,
  profilesOf,
  type DeliveryFamily,
  type DeliveryOverride,
  type DeliveryProfile,
  type FpsOverride,
  type ResOverride,
  type VideoCodec,
  type VideoPlan,
} from "@/engine/deliveryProfiles";
import { mtAvailable } from "@/engine/ffmpegCore";
import { MB } from "@/engine/smartCompressor";
import { cn } from "@/lib/utils";
import { deliveryPlatform, videoPlanFor } from "./actions";
import { activeItem, store, useStudio, type MediaItem, type StudioState } from "./store";
import { SPRING } from "./motion/spring";

const setDelivery = (patch: Partial<StudioState["delivery"]>) => store.set((s) => ({ delivery: { ...s.delivery, ...patch } }));
const setOverride = (patch: Partial<DeliveryOverride>) =>
  store.set((s) => ({ delivery: { ...s.delivery, override: { ...s.delivery.override, ...patch } } }));

/** The 2K / 1080p choice belongs to the IG HDR profile: don't carry it into another one. */
const withoutHdrRes = (d: StudioState["delivery"]): DeliveryOverride =>
  d.philosophy === "hdr" && familyOf(d.platformId) === "instagram" ? { ...d.override, res: "auto" } : d.override;

function pickFamily(f: DeliveryFamily) {
  const cur = store.get().delivery.platformId;
  if (familyOf(cur) === f) return;
  setDelivery({ override: withoutHdrRes(store.get().delivery), platformId: f === "tiktok" ? "tiktok" : f === "x" ? "x" : "ig-story" });
}

/** Server render and first paint assume the single-threaded core; corrected right after mount. */
export function useMtCore() {
  const [mt, setMt] = useState(false);
  useEffect(() => setMt(mtAvailable()), []);
  return mt;
}

export function ExportAdvisor() {
  const d = useStudio((s) => s.delivery);
  const item = useStudio(activeItem);
  const safeZone = useStudio((s) => s.view.safeZone);
  const family = familyOf(d.platformId);
  const profile = profileFor(family, d.philosophy);
  const photo = deliveryPlatform(store.get(), item);
  const plan = videoPlanFor(d, item, useMtCore());
  const isPhoto = item?.kind === "image";
  const hdrSource = !!item?.video && item.video.transfer !== "sdr";
  const risk = igFourKRisk(d.platformId, d) && !d.igKeep4k;
  const [manual, setManual] = useState(false);
  const overridden = JSON.stringify(d.override) !== JSON.stringify(DEFAULT_OVERRIDE);

  // Fit surfaces never upscale: show what the file will actually be.
  const srcLong = item ? Math.max(item.width, item.height) : Infinity;
  const photoSpec = photo.frame
    ? `${photo.frame.w}×${photo.frame.h}`
    : photo.fitWidth
      ? `${photo.fitWidth}px wide`
      : (photo.longEdge ?? 0) > srcLong
        ? `${srcLong}px (source · no upscale)`
        : `${photo.longEdge}px long edge`;

  return (
    <section aria-label="Export advisor" className="flex flex-col gap-3 rounded-xl border border-border bg-background/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-mono text-[10px] font-medium tracking-[0.14em] whitespace-nowrap text-muted-foreground uppercase">
          <Gauge className="size-3.5 text-accent-gold" />
          Export advisor
        </span>
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={family}
          onValueChange={(v) => v && pickFamily(v as DeliveryFamily)}
          aria-label="Delivery platform family"
        >
          {(["tiktok", "instagram", "x"] as DeliveryFamily[]).map((f) => (
            <ToggleGroupItem key={f} value={f} className="h-7 px-2.5 text-[11px]">
              {FAMILY_LABEL[f]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {/* Philosophy cards */}
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Export philosophy">
        {profilesOf(family).map((p) => {
          const ph = p.philosophy;
          const on = profile.philosophy === ph;
          return (
            <button
              key={ph}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => !on && setDelivery({ philosophy: ph, igKeep4k: false, override: withoutHdrRes(d), ...(ph === "hdr" && { hdr: "preserve" as const }) })}
              className={cn(
                "relative flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition-colors",
                ph === "hdr" ? "col-span-2" : "min-h-[74px]",
                on ? "border-accent-gold/70 bg-accent-gold/10" : "border-border hover:border-foreground/30",
              )}
            >
              <span className={cn("pr-4 font-mono text-[8.5px] leading-tight tracking-[0.12em]", on ? "text-accent-gold" : "text-muted-foreground")}>
                [{PHILOSOPHY_LABEL[ph]}]
              </span>
              <span className="flex flex-wrap items-center gap-1.5 text-[12px] leading-snug font-medium">
                {p.name}
                {ph === "hdr" && <HdrTag>HDR · HLG</HdrTag>}
              </span>
              {ph === "sweet" && (
                <span className="font-mono text-[8.5px] tracking-wider text-muted-foreground">DEFAULT</span>
              )}
              {on && (
                <motion.span layoutId="philo-check" transition={SPRING} className="absolute top-2 right-2 text-accent-gold">
                  <Check className="size-3.5" />
                </motion.span>
              )}
            </button>
          );
        })}
      </div>

      <AnimatePresence initial={false}>
        {(profile.philosophy === "hdr" || hdrSource) && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={SPRING}
            className="overflow-hidden"
          >
            <HdrPanel profile={profile} plan={plan} item={item} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Live spec */}
      <div className="grid gap-1 rounded-lg bg-muted/40 px-2.5 py-2 font-mono text-[10px] leading-relaxed tabular-nums" aria-label="Resolved export spec">
        <span className="flex justify-between gap-2">
          <span className="text-muted-foreground">PHOTO</span>
          <span className="text-right">
            {photoSpec} · ≤{(photo.maxBytes / MB).toFixed(1)} MB · {profile.philosophy === "hdr" ? "sRGB" : profile.colour.split(" · ")[0]}
          </span>
        </span>
        <span className="flex justify-between gap-2">
          <span className="shrink-0 text-muted-foreground">VIDEO</span>
          <span className="text-right">{plan.summary}</span>
        </span>
        {!isPhoto && !!item?.duration && (
          <span className="flex justify-between gap-2">
            <span className="shrink-0 text-muted-foreground">ENCODE</span>
            <span className="text-right">{about(estimateSeconds(plan, item.duration))} in this browser</span>
          </span>
        )}
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">{profile.why}</p>
      {profile.caveat && <p className="-mt-1.5 text-[11px] leading-relaxed text-amber-600 dark:text-amber-400/90">{profile.caveat}</p>}

      {/* Instagram 4K advisory */}
      <AnimatePresence initial={false}>
        {risk && (
          <motion.div
            role="alert"
            aria-label="Instagram 4K warning"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={SPRING}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-2.5">
              <p className="text-[11.5px] leading-relaxed">{IG_4K_WARNING}</p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  className="h-7 text-[11px]"
                  onClick={() => setDelivery({ philosophy: "sweet", override: { ...d.override, res: "auto", fps: "auto" }, igKeep4k: false })}
                >
                  Switch to IG Anti-Crush 1080p60
                </Button>
                <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => setDelivery({ igKeep4k: true })}>
                  Keep 4K
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Platform toggles */}
      {family === "tiktok" && (
        <label className="flex items-center justify-between gap-2 text-[12px]">
          <span>TikTok UI safe-zone overlay</span>
          <Switch checked={safeZone} onCheckedChange={(v) => store.set((s) => ({ view: { ...s.view, safeZone: v } }))} aria-label="TikTok UI safe-zone overlay" />
        </label>
      )}
      {family === "x" && (
        <label className="flex items-start justify-between gap-2 text-[12px]">
          <span className="flex flex-col gap-0.5">
            <span className="flex items-center gap-1.5">
              <Badge className="h-4 bg-amber-500/90 px-1 font-mono text-[8.5px] tracking-wider text-black">BETA</Badge>
              Lossless PNG Alpha Bypass
            </span>
            <span className="text-[10.5px] leading-snug text-muted-foreground">
              Exports a true-colour PNG with one 99.6 %-opaque pixel. Folklore since X flattened transparency in 2019 — test before relying on it.
            </span>
          </span>
          <Switch checked={d.pngBypass} onCheckedChange={(v) => setDelivery({ pngBypass: v })} aria-label="Lossless PNG Alpha Bypass" />
        </label>
      )}

      {/* Upload checklist */}
      <ul className="flex flex-col gap-1" aria-label="Upload checklist">
        {profile.checklist.map((c) => (
          <li key={c} className="flex items-start gap-1.5 text-[11px] leading-snug">
            <Check className="mt-px size-3 shrink-0 text-emerald-500" />
            <span>{c}</span>
          </li>
        ))}
      </ul>

      {/* HandBrake manual override */}
      <button
        type="button"
        onClick={() => setManual((m) => !m)}
        aria-expanded={manual}
        className="flex items-center justify-between rounded-md py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <span className="flex items-center gap-1.5">
          <SlidersHorizontal className="size-3.5" />
          Manual override (HandBrake)
          {overridden && <span className="size-1.5 rounded-full bg-accent-gold" aria-label="override active" />}
        </span>
        <ChevronDown className={cn("size-3.5 transition-transform", manual && "rotate-180")} />
      </button>
      <AnimatePresence initial={false}>
        {manual && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={SPRING}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-2.5 pb-1">
              <OverrideRow label="Resolution">
                <ToggleGroup
                  type="single"
                  size="sm"
                  variant="outline"
                  value={d.override.res}
                  onValueChange={(v) => v && setOverride({ res: v as ResOverride })}
                  aria-label="Resolution override"
                  className="flex-wrap justify-end"
                >
                  {(
                    [
                      ["auto", "Profile"],
                      ["orig", "Original"],
                      ["2160", "4K"],
                      ["1440", "1440p"],
                      ["1080", "1080p"],
                    ] as const
                  ).map(([v, l]) => (
                    <ToggleGroupItem key={v} value={v} className="h-6 px-1.5 text-[10px]">
                      {l}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </OverrideRow>
              <OverrideRow label="Frame rate">
                <ToggleGroup
                  type="single"
                  size="sm"
                  variant="outline"
                  value={d.override.fps}
                  onValueChange={(v) => v && setOverride({ fps: v as FpsOverride })}
                  aria-label="Frame rate override"
                >
                  {(
                    [
                      ["auto", "Profile"],
                      ["orig", "Original"],
                      ["60", "60"],
                      ["30", "30"],
                    ] as const
                  ).map(([v, l]) => (
                    <ToggleGroupItem key={v} value={v} disabled={plan.output === "hlg"} className="h-6 px-1.5 text-[10px]">
                      {l}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </OverrideRow>
              <OverrideRow label="Codec">
                <ToggleGroup
                  type="single"
                  size="sm"
                  variant="outline"
                  value={plan.codec}
                  disabled={plan.output === "hlg"}
                  onValueChange={(v) => v && setOverride({ codec: v as VideoCodec })}
                  aria-label="Video codec"
                >
                  <ToggleGroupItem value="h264" className="h-6 px-1.5 text-[10px]">H.264 High</ToggleGroupItem>
                  <ToggleGroupItem
                    value="hevc"
                    disabled={!plan.mt}
                    title={plan.mt ? "Smaller files, slower encode" : "HEVC needs the multi-threaded encoder, which this page or browser doesn't allow"}
                    className="h-6 px-1.5 text-[10px]"
                  >
                    {plan.output === "hlg" ? "HEVC Main10" : "HEVC"}
                  </ToggleGroupItem>
                </ToggleGroup>
              </OverrideRow>
              <div className="flex flex-col gap-1.5">
                <span className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Video quality · CRF (lower = better)</span>
                  <span className="font-mono text-foreground tabular-nums">{d.override.crf ?? `${profile.video.crf} · profile`}</span>
                </span>
                <Slider
                  aria-label="CRF quality"
                  min={12}
                  max={30}
                  step={1}
                  value={[d.override.crf ?? profile.video.crf]}
                  onValueChange={([v]) => setOverride({ crf: v })}
                />
              </div>
              <OverrideRow label="Exact target size">
                <span className="flex items-center gap-1">
                  <input
                    aria-label="Exact target MB"
                    inputMode="decimal"
                    value={d.targetMB}
                    onChange={(e) => setDelivery({ targetMB: e.target.value.replace(/[^\d.]/g, "") })}
                    placeholder={(photo.maxBytes / MB).toFixed(1)}
                    className="h-6 w-16 rounded-md border border-border bg-background px-1.5 text-right font-mono text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-accent-gold/40"
                  />
                  <span className="font-mono text-[10px] text-muted-foreground">MB</span>
                </span>
              </OverrideRow>
              <p className="text-[10.5px] leading-snug text-muted-foreground">
                A target MB switches video to single-pass ABR for that size; photos binary-search JPEG/WebP quality under it.
              </p>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 self-start text-[11px]"
                disabled={!overridden && !d.targetMB}
                onClick={() => setDelivery({ override: { ...DEFAULT_OVERRIDE }, targetMB: "" })}
              >
                <RotateCcw data-icon="inline-start" />
                Back to profile
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/** Encode time is a rough guess; say so by rounding hard. */
function about(sec: number) {
  if (sec < 50) return `≈ ${Math.max(5, Math.round(sec / 5) * 5)} s`;
  const min = sec / 60;
  if (min < 10) return `≈ ${Math.max(1, Math.round(min))} min`;
  if (min < 90) return `≈ ${Math.round(min / 5) * 5} min`;
  return `≈ ${(min / 60).toFixed(1)} h`;
}

function HdrTag({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-px font-mono text-[8.5px] leading-4 tracking-wider",
        muted ? "border-border text-muted-foreground" : "border-accent-gold/50 bg-accent-gold/10 text-accent-gold",
      )}
    >
      {!muted && <Sun className="size-2.5" />}
      {children}
    </span>
  );
}

const segment = "h-8 flex-1 text-[11px] data-[state=on]:border-accent-gold/70 data-[state=on]:bg-accent-gold/10";

/** Source facts, the preserve / tone-map choice and what it will do to this clip. */
function HdrPanel({ profile, plan, item }: { profile: DeliveryProfile; plan: VideoPlan; item: MediaItem | null }) {
  const d = useStudio((s) => s.delivery);
  const v = item?.video;
  const hdrSource = !!v && v.transfer !== "sdr";
  const isHdrProfile = profile.philosophy === "hdr";
  const canPreserve = profilesOf(profile.family).some((p) => p.philosophy === "hdr");
  // Other profiles always tone-map, so the switch shows what really happens.
  const value = isHdrProfile && d.hdr === "preserve" ? "preserve" : "sdr";

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-2.5" role="group" aria-label="HDR options">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-auto font-mono text-[9px] tracking-[0.14em] text-muted-foreground">SOURCE</span>
        {v ? (
          <>
            <HdrTag muted={!hdrSource}>
              {v.transfer === "sdr" ? "SDR" : v.transfer.toUpperCase()} · {v.bitDepth}-BIT
            </HdrTag>
            {v.dolbyVision && <HdrTag muted>DOLBY VISION</HdrTag>}
          </>
        ) : (
          <span className="text-[11px] text-muted-foreground">{item?.kind === "image" ? "Photo" : item ? "Not recognised" : "No clip selected"}</span>
        )}
      </div>

      {item?.kind === "image" ? (
        <p className="text-[11px] leading-snug text-muted-foreground">
          This profile changes video only. Photos stay sRGB JPEG; their HDR travels in the gain map.
        </p>
      ) : (
        <>
          {(hdrSource || !v) && (
            <ToggleGroup
              type="single"
              size="sm"
              variant="outline"
              value={value}
              onValueChange={(x) => {
                if (x === "preserve") setDelivery({ hdr: "preserve", philosophy: "hdr" });
                else if (x === "sdr") setDelivery({ hdr: "sdr" });
              }}
              aria-label="HDR handling"
              className="w-full"
            >
              <ToggleGroupItem value="preserve" disabled={!canPreserve} title={canPreserve ? undefined : "X has no HDR profile here"} className={segment}>
                Preserve HDR
              </ToggleGroupItem>
              <ToggleGroupItem value="sdr" className={segment}>
                Tone-map to SDR
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          {profile.id === "ig-hdr" && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">Resolution</span>
              <ToggleGroup
                type="single"
                size="sm"
                variant="outline"
                value={d.override.res === "auto" ? "1440" : d.override.res}
                onValueChange={(x) => x && setOverride({ res: x as ResOverride })}
                aria-label="HDR resolution"
              >
                <ToggleGroupItem value="1440" className="h-7 px-3 text-[11px]">2K · 1440</ToggleGroupItem>
                <ToggleGroupItem value="1080" className="h-7 px-3 text-[11px]">1080p</ToggleGroupItem>
              </ToggleGroup>
            </div>
          )}
          {v && plan.notes.length > 0 && (
            <ul className="flex flex-col gap-0.5 text-[11px] leading-snug text-muted-foreground" aria-label="What happens to this clip">
              {plan.notes.map((n) => (
                <li key={n} className="flex gap-1.5">
                  <span aria-hidden className="mt-[6px] size-1 shrink-0 rounded-full bg-muted-foreground/60" />
                  {n}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function OverrideRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="shrink-0 text-[11px] text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}
