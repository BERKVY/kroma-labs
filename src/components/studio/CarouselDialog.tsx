"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Download, GalleryHorizontalEnd, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatBytes } from "@/engine/smartCompressor";
import { activeItem, store, useStudio } from "./store";
import { downloadBlob, flagInvalid } from "./actions";
import { exportCarousel, gradedPreview, planCarousel, SLIDE_H, SLIDE_W, suggestSlides, type CarouselSlide } from "./carousel";
import { notify } from "./motion/MotionToast";
import { SPRING } from "./motion/spring";

/** Seamless Carousel — split a wide frame into swipeable 4:5 slides. */
export function CarouselDialog() {
  const open = useStudio((s) => s.carouselOpen);
  const item = useStudio(activeItem);
  const [preview, setPreview] = useState<{ url: string; w: number; h: number } | null>(null);
  const [slides, setSlides] = useState(3);
  const [pos, setPos] = useState(0.5);
  const [busy, setBusy] = useState<{ label: string; ratio: number } | null>(null);
  const [result, setResult] = useState<{ slides: CarouselSlide[]; zip: Blob; zipName: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    const p = gradedPreview(1600);
    setPreview(p);
    if (p) setSlides(suggestSlides(p.w / p.h));
    setPos(0.5);
  }, [open, item?.id]);

  const plan = useMemo(
    () => (item ? planCarousel(item.width, item.height, slides, pos) : null),
    [item, slides, pos],
  );

  const run = async () => {
    if (!plan) return;
    setResult(null);
    try {
      const r = await exportCarousel(plan, { onProgress: (label, ratio) => setBusy({ label, ratio }) });
      setResult(r);
      store.set((s) => ({ confettiPulse: s.confettiPulse + 1 }));
      notify.success(`${plan.slides} slides · ${SLIDE_W}×${SLIDE_H} · zipped`);
    } catch (err) {
      flagInvalid(err instanceof Error ? err.message : "Carousel export failed");
    } finally {
      setBusy(null);
    }
  };

  const crop = plan && item ? plan.crop : null;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && store.set({ carouselOpen: o })}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GalleryHorizontalEnd className="size-4 text-accent-gold" /> Seamless Carousel
            <span className="rounded-full border border-accent-gold/40 px-2 py-0.5 font-mono text-[9px] tracking-widest text-accent-gold tabular-nums">
              {slides}× {SLIDE_W}×{SLIDE_H}
            </span>
          </DialogTitle>
          <DialogDescription>
            One panorama, {slides} swipeable 4:5 slides. Pixel-exact boundaries — no overlap, no gap — so the image flows across the swipe.
          </DialogDescription>
        </DialogHeader>

        {!item || item.kind !== "image" || !preview || !crop ? (
          <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Open a photo to build a carousel.</p>
        ) : (
          <div className="flex flex-col gap-4">
            {/* Preview with crop + slice lines */}
            <div className="relative mx-auto w-full overflow-hidden rounded-lg bg-muted" style={{ aspectRatio: `${preview.w} / ${preview.h}`, maxHeight: "46dvh", maxWidth: `calc(46dvh * ${preview.w / preview.h})` }}>
              <img src={preview.url} alt="" className="absolute inset-0 size-full object-cover" draggable={false} />
              {/* dim outside the crop */}
              <div
                className="absolute rounded-[2px] shadow-[0_0_0_9999px_rgba(0,0,0,0.55)] ring-1 ring-accent-gold"
                style={{
                  left: `${(crop.x / item.width) * 100}%`,
                  top: `${(crop.y / item.height) * 100}%`,
                  width: `${(crop.w / item.width) * 100}%`,
                  height: `${(crop.h / item.height) * 100}%`,
                  transition: "left 120ms, top 120ms, width 220ms, height 220ms",
                }}
              >
                {Array.from({ length: slides - 1 }, (_, i) => (
                  <motion.div
                    key={`${slides}-${i}`}
                    initial={{ scaleY: 0 }}
                    animate={{ scaleY: 1 }}
                    transition={SPRING}
                    className="absolute inset-y-0 w-px bg-accent-gold"
                    style={{ left: `${((i + 1) / slides) * 100}%` }}
                  />
                ))}
                {Array.from({ length: slides }, (_, i) => (
                  <span
                    key={i}
                    className="absolute top-1.5 rounded bg-black/60 px-1.5 py-px font-mono text-[10px] text-white tabular-nums"
                    style={{ left: `calc(${(i / slides) * 100}% + 6px)` }}
                  >
                    {i + 1}/{slides}
                  </span>
                ))}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-[auto_1fr_auto] sm:items-end">
              <div className="flex flex-col gap-1.5">
                <span className="font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase">Slides</span>
                <ToggleGroup type="single" size="sm" variant="outline" value={String(slides)} onValueChange={(v) => v && setSlides(Number(v))}>
                  {[2, 3, 4].map((n) => (
                    <ToggleGroupItem key={n} value={String(n)} className="w-10 font-mono text-xs" aria-label={`${n} slides`}>
                      {n}×
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
              <div className="flex flex-col gap-2">
                <span className="font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase">
                  {plan?.axis === "x" ? "Horizontal position" : plan?.axis === "y" ? "Vertical position" : "Position — frame fits exactly"}
                </span>
                <Slider className="kroma-slider" min={0} max={100} step={1} disabled={!plan?.axis} value={[Math.round(pos * 100)]} onValueChange={([v]) => setPos(v / 100)} />
              </div>
              <Button className="h-10 min-w-44" disabled={!!busy} onClick={run}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                {busy ? busy.label : `Export ${slides} slides (.zip)`}
              </Button>
            </div>

            {busy && (
              <div className="h-1 overflow-hidden rounded-full bg-muted">
                <motion.div className="h-full bg-accent-gold" animate={{ width: `${busy.ratio * 100}%` }} transition={{ type: "tween", duration: 0.25 }} />
              </div>
            )}

            <AnimatePresence>
              {result && (
                <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING} className="flex flex-col gap-2">
                  <div className="flex gap-[2px] overflow-x-auto rounded-md bg-black p-[2px]">
                    {result.slides.map((sl) => (
                      <figure key={sl.index} className="relative w-40 shrink-0">
                        <img src={sl.url} alt={`Slide ${sl.index}`} className="block aspect-[4/5] w-full object-cover" />
                        <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 px-1.5 pt-4 pb-1 font-mono text-[9px] text-white/90 tabular-nums">
                          {sl.index}/{result.slides.length} · {formatBytes(sl.bytes)} · q{sl.quality}
                          {sl.ssim !== null ? ` · ${(sl.ssim * 100).toFixed(1)}%` : ""}
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
                    <span className="truncate font-mono text-[11px]">{result.zipName}</span>
                    <Button variant="outline" size="sm" className="h-7 text-[11px]" onClick={() => downloadBlob(result.zip, result.zipName)}>
                      <Download className="size-3" /> Download again
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Upload in order 1 → {result.slides.length} as one carousel post; keep Instagram&apos;s crop at 4:5 (original) so the seams line up.
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
