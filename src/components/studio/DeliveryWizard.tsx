"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  Download,
  Layers,
  Lock,
  LockOpen,
  QrCode,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Sun,
} from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { PLATFORMS, MB, formatBytes, type PlatformId } from "@/engine/smartCompressor";
import type { FillMode } from "@/engine/canvasFill";
import { cn } from "@/lib/utils";
import { deliveryPlatform, exportActive, exportBatch, effectiveMaxBytes, videoPlanFor } from "./actions";
import { ExportAdvisor, useMtCore } from "./ExportAdvisor";
import { labEnabled } from "./labs";
import { MusicStoryCard } from "./MusicStoryCard";
import { activeItem, store, useStudio, type StudioState } from "./store";
import { MorphSelect } from "./motion/MorphSelect";
import { PlatformBadges } from "./motion/PlatformBadges";
import { ShimmerButton } from "./motion/ShimmerButton";
import { TextSwap } from "./motion/TextSwap";
import { SuccessCheck } from "./motion/SuccessCheck";
import { NumberPop } from "./motion/NumberPop";
import { DissolveInput } from "./motion/DissolveInput";
import { SpringCheckbox } from "./motion/SpringCheckbox";
import { IconSwap } from "./motion/IconSwap";
import { TiltCard } from "./motion/TiltCard";
import { TextReveal } from "./motion/TextReveal";
import { LearnMoreLink } from "./motion/LearnMoreLink";
import { SPRING } from "./motion/spring";

const setDelivery = (patch: Partial<StudioState["delivery"]>) =>
  store.set((s) => ({ delivery: { ...s.delivery, ...patch } }));

export function DeliveryWizard({ showSummary = true }: { showSummary?: boolean }) {
  const d = useStudio((s) => s.delivery);
  const item = useStudio(activeItem);
  const readyCount = useStudio((s) => s.items.filter((i) => i.status === "ready").length);
  const platform = deliveryPlatform({ ...store.get(), delivery: d }, item);
  const maxBytes = useStudio((s) => effectiveMaxBytes(s, platform));
  const isVideo = item?.kind === "video";
  const isPhoto = item?.kind === "image";
  const plan = videoPlanFor(d, item, useMtCore());
  const hlg = isVideo && plan.output === "hlg";
  const png = d.platformId === "x" && d.pngBypass;
  const gainMapLab = useStudio((s) => labEnabled(s, "gainMap"));
  const needsFill =
    !!platform.frame && !!item && Math.abs(item.width / item.height - platform.frame.w / platform.frame.h) > 0.02;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-mono text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">Platform Delivery</h3>
          <PlatformBadges active={d.platformId} onPick={(id) => setDelivery({ platformId: id })} />
        </div>
        <LearnMoreLink className="self-start whitespace-nowrap" onClick={() => store.set({ igModalOpen: true })}>
          IG Web High-Quality Upload Guide
        </LearnMoreLink>
      </header>

      <MorphSelect<PlatformId>
        ariaLabel="Delivery platform"
        value={d.platformId}
        onChange={(v) => setDelivery({ platformId: v })}
        options={PLATFORMS.map((p) => ({ value: p.id, label: p.label, hint: p.aspectLabel.split(" · ")[1] ?? p.aspectLabel }))}
      />

      <ExportAdvisor />

      <div className="grid grid-cols-[1fr_auto] items-center gap-2">
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={d.fillMode}
          onValueChange={(v) => v && setDelivery({ fillMode: v as FillMode })}
          aria-label="Aspect fill mode"
          className="w-full"
        >
          <ToggleGroupItem value="ambient" className="h-8 flex-1 text-[11px]">Ambient</ToggleGroupItem>
          <ToggleGroupItem value="matte" className="h-8 flex-1 text-[11px]">Matte</ToggleGroupItem>
          <ToggleGroupItem value="crop" className="h-8 flex-1 text-[11px]">Crop</ToggleGroupItem>
        </ToggleGroup>
        <Button
          variant="outline"
          size="icon-sm"
          className="size-8"
          aria-label={d.aspectLock ? "Aspect locked to platform frame" : "Native aspect"}
          aria-pressed={d.aspectLock}
          title={d.aspectLock ? "Locked to platform frame" : "Native aspect (IG 4:5‥1.91:1)"}
          onClick={() => setDelivery({ aspectLock: !d.aspectLock })}
        >
          <IconSwap state={d.aspectLock}>{d.aspectLock ? <Lock /> : <LockOpen />}</IconSwap>
        </Button>
      </div>
      <AnimatePresence initial={false}>
        {(needsFill || d.fillMode === "matte") && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={SPRING}
            className="-mt-2 overflow-hidden text-[11px] leading-relaxed text-muted-foreground"
          >
            {d.fillMode === "ambient" && "Landscape → 9:16 without cropping: blurred dominant-palette backdrop."}
            {d.fillMode === "matte" && (
              <span className="flex flex-wrap items-center gap-2">
                Gallery matte
                <ToggleGroup
                  type="single"
                  size="sm"
                  variant="outline"
                  value={d.matteTone}
                  onValueChange={(v) => v && setDelivery({ matteTone: v as "light" | "dark" })}
                  aria-label="Matte tone"
                >
                  <ToggleGroupItem value="light" className="h-6 px-2 text-[10px]">Paper</ToggleGroupItem>
                  <ToggleGroupItem value="dark" className="h-6 px-2 text-[10px]">Carbon</ToggleGroupItem>
                </ToggleGroup>
              </span>
            )}
            {d.fillMode === "crop" && "Centre crop to fill the frame."}
          </motion.p>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <span className="text-[11px] text-muted-foreground">Target size</span>
          <DissolveInput
            ariaLabel="Target MB"
            inputMode="decimal"
            value={d.targetMB}
            onChange={(v) => setDelivery({ targetMB: v.replace(/[^\d.]/g, "") })}
            placeholder={(platform.maxBytes / MB).toFixed(1)}
            suffix="MB"
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[11px] text-muted-foreground">Format</span>
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={isVideo ? "mp4" : d.format}
            disabled={isVideo}
            onValueChange={(v) => v && setDelivery({ format: v as "jpeg" | "webp" })}
            aria-label="Output format"
            className="w-full"
          >
            {isVideo ? (
              <ToggleGroupItem value="mp4" className="h-8 flex-1 font-mono text-[11px]">
                {hlg ? "HEVC 10-bit" : plan.codec === "hevc" ? "HEVC" : "H.264"}
              </ToggleGroupItem>
            ) : (
              <>
                <ToggleGroupItem value="jpeg" className="h-8 flex-1 font-mono text-[11px]">JPEG</ToggleGroupItem>
                <ToggleGroupItem value="webp" className="h-8 flex-1 font-mono text-[11px]">WebP</ToggleGroupItem>
              </>
            )}
          </ToggleGroup>
        </div>
      </div>

      {isPhoto && item.hasGainMap && gainMapLab && (
        <p className="-mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Sun className={cn("size-3 shrink-0", d.format === "jpeg" && !png && "text-accent-gold")} />
          {png ? "PNG drops the photo's HDR gain map" : d.format === "jpeg" ? "HDR gain map will be preserved" : "WebP drops the HDR gain map. Pick JPEG to keep it"}
        </p>
      )}

      <div className="flex flex-col gap-1">
        <span className="text-[11px] text-muted-foreground">File name</span>
        <DissolveInput
          ariaLabel="File name"
          value={d.fileName}
          onChange={(v) => setDelivery({ fileName: v })}
          placeholder={item ? item.name.replace(/\.[^.]+$/, "") : "kroma-export"}
        />
      </div>

      <div className="flex flex-col">
        <SpringCheckbox
          checked={d.sanitize}
          onChange={(v) => setDelivery({ sanitize: v })}
          label={
            <span className="inline-flex items-center gap-1.5">
              <IconSwap state={d.sanitize}>
                {d.sanitize ? <ShieldCheck className="size-3.5 text-accent-gold" /> : <ShieldOff className="size-3.5" />}
              </IconSwap>
              Privacy sanitizer
            </span>
          }
          hint="Strip GPS & serial numbers · keep camera / lens data"
        />
        <SpringCheckbox
          checked={!hlg}
          onChange={() => undefined}
          disabled
          label="Enforce sRGB IEC61966-2.1"
          hint={hlg ? "Off for this clip: HDR export stays in HLG BT.2020" : "Display P3 / wide gamut converted on decode · always on"}
        />
        <SpringCheckbox
          checked={d.stamp}
          onChange={(v) => setDelivery({ stamp: v })}
          label="EXIF camera stamp on matte"
          disabled={d.fillMode !== "matte" || isVideo}
        />
      </div>

      <div role="group" aria-label="Pro encoding tricks" className="flex flex-col">
        <h4 className="pb-1 font-mono text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">Pro encoding tricks</h4>
        <SpringCheckbox
          checked={d.sharpenOutput}
          onChange={(v) => setDelivery({ sharpenOutput: v })}
          label="Pre-upload output sharpening"
          hint="0.6 px at 18 %, to offset the platform's own softening"
        />
        <SpringCheckbox
          checked={d.dither}
          onChange={(v) => setDelivery({ dither: v })}
          label="Anti-banding night dither"
          hint="1.5 % micro-grain in the shadows so dark skies don't break into steps"
        />
        <SpringCheckbox
          checked={d.cfrLock || hlg}
          onChange={(v) => setDelivery({ cfrLock: v })}
          disabled={isPhoto || hlg}
          label="Strict 60 fps and audio lock"
          hint={
            isPhoto
              ? "Video only"
              : "Constant 60 fps, keyframe every second, AAC 320 kb/s 48 kHz. 24/30 fps footage gets repeated frames, not invented ones"
          }
        />
      </div>

      <ExportControls readyCount={readyCount} maxBytes={isVideo ? null : maxBytes} hasItem={!!item} />
      {isPhoto && <MusicStoryCard />}
      {showSummary && <ExportSummary />}
    </div>
  );
}

function ExportControls({ readyCount, maxBytes, hasItem }: { readyCount: number; maxBytes: number | null; hasItem: boolean }) {
  const job = useStudio((s) => s.job);
  const working = job.status === "working";
  const label = working
    ? job.batch
      ? `Encoding ${Math.min(job.batch.done + 1, job.batch.total)}/${job.batch.total}…`
      : `${job.label}…`
    : job.status === "done"
      ? "Exported"
      : "Optimize & Export";

  return (
    <div className="flex flex-col gap-2">
      <ShimmerButton onClick={() => exportActive()} disabled={!hasItem || working} className="w-full">
        <AnimatePresence initial={false} mode="popLayout">
          {job.status === "done" ? (
            <motion.span key="ok" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={SPRING}>
              <SuccessCheck size={18} className="text-accent-gold-foreground" />
            </motion.span>
          ) : (
            <motion.span key="icon" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={SPRING}>
              {working ? (
                <span className="block size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : (
                <Sparkles className="size-4" />
              )}
            </motion.span>
          )}
        </AnimatePresence>
        <TextSwap text={label} />
      </ShimmerButton>

      {/* progress hairline */}
      <div className="relative h-px w-full overflow-hidden bg-hairline">
        <motion.div
          className="absolute inset-y-0 left-0 bg-accent-gold"
          initial={false}
          animate={{ width: `${(working || job.status === "done" ? job.progress : 0) * 100}%` }}
          transition={SPRING}
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
          {maxBytes !== null && (
            <>
              BUDGET <NumberPop value={maxBytes / MB} format={(v) => `${v.toFixed(2)} MB`} />
            </>
          )}
        </span>
        <Button variant="ghost" size="sm" className="h-7 text-[11px]" disabled={readyCount < 2 || working} onClick={() => exportBatch()}>
          <Layers data-icon="inline-start" />
          Export all ({readyCount})
        </Button>
      </div>

      {/* binary-search trace */}
      <AnimatePresence initial={false}>
        {job.steps.length > 0 && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={SPRING}
            className="overflow-hidden"
          >
            <div className="flex h-9 items-end gap-1" aria-label="Quality search trace">
              {job.steps.map((st, i) => (
                <motion.div
                  key={i}
                  title={`q${st.quality} → ${formatBytes(st.bytes)}`}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={SPRING}
                  className={cn("flex-1 origin-bottom rounded-[2px]", st.fits ? "bg-accent-gold/80" : "bg-destructive/60")}
                  style={{ height: `${30 + ((st.quality - 40) / 60) * 70}%` }}
                />
              ))}
            </div>
            <p className="mt-1 font-mono text-[10px] text-muted-foreground">
              BINARY SEARCH · {job.steps.length} ENCODES · ■ under budget ■ over
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function ExportSummary() {
  const r = useStudio((s) => s.lastExport);
  if (!r) return null;
  const saved = 1 - r.bytes / r.originalBytes;
  const lines = [
    <Row key="enc" k="Encoder" v={r.encoder} />,
    <Row key="rs" k="Resample" v={r.resample} />,
    <Row key="dim" k="Output" v={`${r.width}×${r.height} · ${r.format.toUpperCase()}`} />,
    ...(r.kind === "image" ? [<Row key="q" k="Quality" v={`${r.quality}% of ${formatBytes(r.maxBytes)} budget`} />] : []),
    <Row key="t" k="Time" v={`${(r.elapsedMs / 1000).toFixed(2)} s`} />,
    ...r.notes.map((n, i) => <Row key={`n${i}`} k="•" v={n} />),
  ];
  return (
    <TiltCard max={6} className="rounded-xl">
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-background/60 p-3.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-[12px] font-medium">
            <SuccessCheck size={16} />
            Export summary
          </span>
          <span className="flex items-center gap-1">
            {r.hdr && (
              <Badge className="bg-accent-gold font-mono text-[9px] tracking-wider text-accent-gold-foreground">
                {r.hdr === "hlg" ? "HLG 10-BIT" : "HDR GAIN MAP"}
              </Badge>
            )}
            <Badge variant="outline" className="font-mono text-[9px] tracking-wider">
              {r.platformId.toUpperCase()}
            </Badge>
          </span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col">
            <span className="text-[10px] tracking-wide text-muted-foreground uppercase">Visual retention</span>
            <span className="text-2xl font-semibold tracking-tight">
              {r.ssim !== null ? <NumberPop value={r.ssim * 100} format={(v) => `${v.toFixed(1)}%`} /> : "—"}
            </span>
            <span className="font-mono text-[9px] text-muted-foreground">SSIM vs. graded master</span>
          </div>
          <div className="flex flex-col">
            <span className="text-[10px] tracking-wide text-muted-foreground uppercase">File size</span>
            <span className="text-2xl font-semibold tracking-tight">
              <NumberPop value={r.bytes / MB} format={(v) => `${v.toFixed(2)}`} />
              <span className="ml-0.5 text-xs font-normal text-muted-foreground">MB</span>
            </span>
            <span className="font-mono text-[9px] text-muted-foreground tabular-nums">
              {formatBytes(r.originalBytes)} → {saved >= 0 ? `−${(saved * 100).toFixed(0)}%` : `+${(-saved * 100).toFixed(0)}%`}
            </span>
          </div>
        </div>
        <Separator />
        <TextReveal revealKey={r.id} lines={lines} className="font-mono text-[10.5px] tabular-nums" />
        <div className="flex flex-col gap-1.5">
          <Button variant="outline" size="sm" asChild>
            <a href={r.url} download={r.fileName} title={r.fileName} className="min-w-0">
              <Download data-icon="inline-start" />
              <span className="truncate">{r.fileName}</span>
            </a>
          </Button>
          <Button variant="outline" size="sm" onClick={() => store.set({ sendToPhone: r })}>
            <QrCode data-icon="inline-start" />
            Send to iPhone (QR)
          </Button>
        </div>
      </div>
    </TiltCard>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <span className="flex min-w-0 items-baseline justify-between gap-3 py-[2px]">
      <span className="shrink-0 text-muted-foreground">{k}</span>
      <span className="min-w-0 truncate text-right" title={v}>
        {v}
      </span>
    </span>
  );
}
