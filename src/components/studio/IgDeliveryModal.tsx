"use client";

import { useState } from "react";
import { Clipboard, Download, Puzzle, Sparkles } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatBytes } from "@/engine/smartCompressor";
import { copyImageToClipboard, downloadBlob, exportActive } from "./actions";
import { store, useStudio } from "./store";
import { TextReveal } from "./motion/TextReveal";

type Zone = "story" | "reels" | "none";

/** "IG Web Pro Delivery" — live safe-zone overlays + clipboard / download hand-off. */
export function IgDeliveryModal() {
  const open = useStudio((s) => s.igModalOpen);
  const r = useStudio((s) => s.lastExport);
  const working = useStudio((s) => s.job.status === "working");
  const [zone, setZone] = useState<Zone>("story");

  return (
    <Dialog open={open} onOpenChange={(o) => store.set({ igModalOpen: o })}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            IG Web Pro Delivery
            <span className="rounded-full border border-accent-gold/40 px-2 py-0.5 font-mono text-[9px] tracking-widest text-accent-gold">
              sRGB · 1080
            </span>
          </DialogTitle>
          <DialogDescription>
            Check the safe zones, then hand the exact optimized bytes to Instagram Web.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-6 md:grid-cols-[minmax(0,260px)_1fr]">
          {/* Phone preview */}
          <div className="flex flex-col items-center gap-3">
            <div className="relative aspect-[9/16] w-full max-w-[240px] overflow-hidden rounded-[28px] border-[6px] border-foreground/90 bg-black shadow-2xl">
              {r?.kind === "image" ? (
                <img src={r.url} alt="Export preview" className="absolute inset-0 size-full object-contain" />
              ) : r?.kind === "video" ? (
                <video src={r.url} className="absolute inset-0 size-full object-contain" autoPlay muted loop playsInline />
              ) : (
                <div className="absolute inset-0 grid place-items-center p-6 text-center text-xs text-white/60">
                  Export a frame to preview it here
                </div>
              )}
              {zone !== "none" && <SafeZones zone={zone} />}
            </div>
            <ToggleGroup
              type="single"
              size="sm"
              variant="outline"
              value={zone}
              onValueChange={(v) => v && setZone(v as Zone)}
              aria-label="Safe-zone overlay"
            >
              <ToggleGroupItem value="story" className="h-7 px-3 text-[11px]">Story UI</ToggleGroupItem>
              <ToggleGroupItem value="reels" className="h-7 px-3 text-[11px]">Reels UI</ToggleGroupItem>
              <ToggleGroupItem value="none" className="h-7 px-3 text-[11px]">Off</ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="flex flex-col gap-4">
            {r ? (
              <div className="rounded-lg border border-border bg-muted/40 p-3 font-mono text-[11px]">
                <TextReveal
                  revealKey={r.id}
                  lines={[
                    <span key="f" className="block truncate">{r.fileName}</span>,
                    <span key="s" className="text-muted-foreground">
                      {r.width}×{r.height} · {formatBytes(r.bytes)}
                      {r.ssim !== null && ` · SSIM ${(r.ssim * 100).toFixed(1)}%`}
                    </span>,
                  ]}
                />
              </div>
            ) : (
              <Button onClick={() => exportActive()} disabled={working}>
                <Sparkles data-icon="inline-start" />
                Optimize &amp; export current frame
              </Button>
            )}

            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" disabled={!r || r.kind !== "image"} onClick={() => r && copyImageToClipboard(r)}>
                <Clipboard data-icon="inline-start" />
                Copy image
              </Button>
              <Button disabled={!r} onClick={() => r && downloadBlob(r.blob, r.fileName)}>
                <Download data-icon="inline-start" />
                Download file
              </Button>
            </div>
            <p className="-mt-2 text-[11px] leading-relaxed text-muted-foreground">
              The clipboard only carries PNG, so Instagram re-encodes pasted images. Uploading the downloaded file keeps
              KROMA’s exact encode.
            </p>

            <ol className="flex flex-col gap-2.5 text-[13px]">
              {[
                ["Desktop viewport", "Open instagram.com in a desktop-width window (≥ 1280px) so the full-resolution uploader is used."],
                ["Upload the file, not a screenshot", "Create → Select from computer → choose the KROMA export. Don't paste or screenshot."],
                ["Mobile app: High-quality uploads", "Settings → Data usage and media quality → turn on “Upload at highest quality”."],
                ["Mind the safe zones", "Keep faces and text out of the hatched Story/Reels UI areas shown on the left."],
                ["Avoid the second pass", "Don't add IG filters or crop in-app: any edit triggers a fresh re-encode."],
              ].map(([t, d], i) => (
                <li key={t} className="flex gap-3">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border border-border font-mono text-[10px] text-muted-foreground">
                    {i + 1}
                  </span>
                  <span>
                    <span className="font-medium">{t}</span>
                    <span className="block text-[12px] leading-relaxed text-muted-foreground">{d}</span>
                  </span>
                </li>
              ))}
            </ol>

            <div className="flex items-start gap-3 rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">
              <Puzzle className="mt-0.5 size-4 shrink-0 text-accent-gold" />
              <span>
                <span className="font-medium text-foreground">KROMA // Pro Upload companion.</span> Load the Manifest V3 extension
                from <code className="font-mono">/chrome-extension</code> (chrome://extensions → Developer mode → Load unpacked) to get a
                drop-zone pill and checklist directly on instagram.com.
              </span>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SafeZones({ zone }: { zone: "story" | "reels" }) {
  const hatch = "repeating-linear-gradient(135deg, rgba(239,68,68,0.28) 0 5px, transparent 5px 10px)";
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 text-[8px] font-medium text-white">
      {/* top: profile / progress bar */}
      <div className="absolute inset-x-0 top-0 flex items-start gap-1.5 p-2" style={{ height: "13%", background: hatch }}>
        <span className="mt-1 h-0.5 flex-1 rounded bg-white/70" />
      </div>
      <div className="absolute top-[4.5%] left-2 flex items-center gap-1">
        <span className="size-4 rounded-full bg-white/80" />
        <span className="h-1.5 w-10 rounded bg-white/70" />
      </div>
      {zone === "story" ? (
        <div className="absolute inset-x-0 bottom-0 flex items-end gap-2 p-2.5" style={{ height: "18%", background: hatch }}>
          <span className="h-6 flex-1 rounded-full border border-white/70" />
          <span className="size-4 rounded-full border border-white/70" />
        </div>
      ) : (
        <>
          <div className="absolute inset-x-0 bottom-0 flex flex-col justify-end gap-1 p-2.5" style={{ height: "26%", background: hatch }}>
            <span className="h-1.5 w-2/3 rounded bg-white/70" />
            <span className="h-1.5 w-1/2 rounded bg-white/60" />
          </div>
          <div className="absolute right-0 bottom-[26%] flex w-[14%] flex-col items-center gap-3 py-3" style={{ top: "42%", background: hatch }}>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="size-3.5 rounded-full border border-white/80" />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
