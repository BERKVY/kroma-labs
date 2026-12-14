"use client";

import { useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import { useStudio } from "./store";
import { NumberPop } from "./motion/NumberPop";
import { cn } from "@/lib/utils";

/** Live RGB parade-overlay histogram of the graded output (256px proxy, ~9 Hz). */
export function Histogram({ className }: { className?: string }) {
  const hist = useStudio((s) => s.histogram);
  const palette = useStudio((s) => s.palette);
  const ref = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme !== "light";

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = c.clientWidth * dpr;
    const H = c.clientHeight * dpr;
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, W, H);
    // graticule
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const x = Math.round((W * i) / 4) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    if (!hist) return;
    const max = Math.max(1, hist.max);
    const draw = (data: Uint32Array, color: string) => {
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let i = 0; i < 256; i++) {
        const v = Math.sqrt(Math.min(1, data[i] / max)); // sqrt scale shows shadows/highlights detail
        ctx.lineTo((i / 255) * W, H - v * (H - 2));
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };
    ctx.globalCompositeOperation = dark ? "lighter" : "multiply";
    const a = dark ? 0.55 : 0.4;
    if (dark) {
      draw(hist.r, `rgba(239,68,68,${a})`);
      draw(hist.g, `rgba(34,197,94,${a})`);
      draw(hist.b, `rgba(59,130,246,${a})`);
    } else {
      draw(hist.r, `rgba(34,211,238,${a})`); // cyan absorbs red channel in multiply
      draw(hist.g, `rgba(217,70,239,${a})`);
      draw(hist.b, `rgba(250,204,21,${a})`);
    }
    ctx.globalCompositeOperation = "source-over";
  }, [hist, dark]);

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="relative h-24 overflow-hidden rounded-md border border-border bg-background/70">
        <canvas ref={ref} className="absolute inset-0 size-full" aria-label="RGB histogram" />
        <span
          className={cn(
            "absolute top-1.5 left-1.5 size-1.5 rounded-full transition-colors",
            hist && hist.clipLow > 0.005 ? "bg-sky-400" : "bg-foreground/15",
          )}
          title="Shadow clipping"
        />
        <span
          className={cn(
            "absolute top-1.5 right-1.5 size-1.5 rounded-full transition-colors",
            hist && hist.clipHigh > 0.005 ? "bg-red-500" : "bg-foreground/15",
          )}
          title="Highlight clipping"
        />
      </div>
      <div className="flex items-center justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
        <span>
          CLIP ▼ <NumberPop value={(hist?.clipLow ?? 0) * 100} format={(v) => `${v.toFixed(1)}%`} pop={false} />
        </span>
        <div className="flex gap-1" aria-label="Dominant palette">
          {palette.slice(0, 5).map((c) => (
            <span key={c} title={c} className="size-3 rounded-[3px] ring-1 ring-foreground/10" style={{ background: c }} />
          ))}
        </div>
        <span>
          <NumberPop value={(hist?.clipHigh ?? 0) * 100} format={(v) => `${v.toFixed(1)}%`} pop={false} /> ▲ CLIP
        </span>
      </div>
    </div>
  );
}
