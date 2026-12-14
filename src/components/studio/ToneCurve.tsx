"use client";

/**
 * Interactive 5-point monotone-cubic tone curve (Luma + R/G/B).
 * Drag points; double-click a point or the background to reset the channel.
 */
import { motion } from "framer-motion";
import { useMemo, useRef, useState, type PointerEvent } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { splinePath } from "@/engine/curve";
import { IDENTITY_CURVE, type CurveChannel, type CurvePoint } from "@/engine/params";
import { cn } from "@/lib/utils";
import { setCurve } from "./actions";
import { useStudio } from "./store";
import { SPRING } from "./motion/spring";

const SIZE = 256;
const PAD = 10; // keeps endpoint anchors fully visible
const CH: { key: CurveChannel; label: string; color: string }[] = [
  { key: "luma", label: "Luma", color: "var(--foreground)" },
  { key: "r", label: "R", color: "#ef4444" },
  { key: "g", label: "G", color: "#22c55e" },
  { key: "b", label: "B", color: "#3b82f6" },
];

export function ToneCurve() {
  const curves = useStudio((s) => s.params.curves);
  const hist = useStudio((s) => s.histogram);
  const [channel, setChannel] = useState<CurveChannel>("luma");
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pts = curves[channel];
  const meta = CH.find((c) => c.key === channel)!;

  const toLocal = (e: PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const span = SIZE + PAD * 2;
    const vx = ((e.clientX - r.left) / r.width) * span - PAD;
    const vy = ((e.clientY - r.top) / r.height) * span - PAD;
    return {
      x: Math.min(1, Math.max(0, vx / SIZE)),
      y: Math.min(1, Math.max(0, 1 - vy / SIZE)),
    };
  };

  const onMove = (e: PointerEvent) => {
    if (drag === null) return;
    const p = toLocal(e);
    const next = pts.map((q) => ({ ...q }));
    const lo = drag === 0 ? 0 : next[drag - 1].x + 0.03;
    const hi = drag === next.length - 1 ? 1 : next[drag + 1].x - 0.03;
    const endpoint = drag === 0 || drag === next.length - 1;
    next[drag] = { x: endpoint ? next[drag].x : Math.min(hi, Math.max(lo, p.x)), y: p.y };
    setCurve(channel, next);
  };

  const histPath = useMemo(() => {
    if (!hist) return "";
    const src = channel === "luma" ? hist.l : hist[channel];
    let max = 1;
    for (let i = 2; i < 254; i++) max = Math.max(max, src[i]);
    let d = `M0,${SIZE}`;
    for (let i = 0; i < 256; i++) d += `L${i},${SIZE - Math.min(1, src[i] / max) * SIZE * 0.9}`;
    return d + `L${SIZE},${SIZE}Z`;
  }, [hist, channel]);

  const active = drag ?? hover;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={channel}
          onValueChange={(v) => v && setChannel(v as CurveChannel)}
          aria-label="Curve channel"
        >
          {CH.map((c) => (
            <ToggleGroupItem key={c.key} value={c.key} className="h-7 min-w-9 px-2 font-mono text-[11px]">
              <span className="mr-1 inline-block size-1.5 rounded-full" style={{ background: c.color }} />
              {c.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
          {active !== null ? `IN ${Math.round(pts[active].x * 255)} · OUT ${Math.round(pts[active].y * 255)}` : "5-PT SPLINE"}
        </span>
      </div>

      <div className="relative aspect-square w-full overflow-hidden rounded-lg border border-border bg-background/50">
        <svg
          ref={svgRef}
          viewBox={`${-PAD} ${-PAD} ${SIZE + PAD * 2} ${SIZE + PAD * 2}`}
          className="absolute inset-0 size-full touch-none select-none"
          onPointerMove={onMove}
          onPointerUp={() => setDrag(null)}
          onPointerCancel={() => setDrag(null)}
          onDoubleClick={(e) => {
            if ((e.target as Element).tagName !== "circle") setCurve(channel, IDENTITY_CURVE.map((p) => ({ ...p })));
          }}
        >
          {histPath && <path d={histPath} fill="currentColor" className="text-foreground/[0.06]" />}
          {[0.25, 0.5, 0.75].map((g) => (
            <g key={g} className="text-foreground/10" stroke="currentColor" strokeWidth={0.75}>
              <line x1={g * SIZE} x2={g * SIZE} y1={0} y2={SIZE} />
              <line y1={g * SIZE} y2={g * SIZE} x1={0} x2={SIZE} />
            </g>
          ))}
          <line x1={0} y1={SIZE} x2={SIZE} y2={0} stroke="currentColor" className="text-foreground/15" strokeDasharray="3 4" strokeWidth={0.75} />
          {CH.filter((c) => c.key !== channel).map((c) => (
            <path key={c.key} d={splinePath(curves[c.key], SIZE, SIZE)} fill="none" stroke={c.color} strokeOpacity={0.22} strokeWidth={1} />
          ))}
          <path d={splinePath(pts, SIZE, SIZE)} fill="none" stroke={meta.color} strokeWidth={1.75} strokeLinecap="round" />
          {pts.map((p: CurvePoint, i: number) => (
            <motion.circle
              key={i}
              cx={p.x * SIZE}
              cy={(1 - p.y) * SIZE}
              r={6}
              initial={false}
              animate={{ r: drag === i ? 8 : hover === i ? 7 : 5.5 }}
              transition={SPRING}
              className={cn("cursor-grab", drag === i && "cursor-grabbing")}
              fill={drag === i ? "var(--accent-gold)" : "var(--panel)"}
              stroke={drag === i ? "var(--accent-gold)" : meta.color}
              strokeWidth={1.75}
              onPointerDown={(e) => {
                (e.target as Element).setPointerCapture?.(e.pointerId);
                svgRef.current?.setPointerCapture(e.pointerId);
                setDrag(i);
              }}
              onPointerEnter={() => setHover(i)}
              onPointerLeave={() => setHover(null)}
              onDoubleClick={() => {
                const next = pts.map((q) => ({ ...q }));
                next[i] = { x: next[i].x, y: next[i].x };
                setCurve(channel, next);
              }}
            />
          ))}
        </svg>
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Drag the anchors. Double-click an anchor to flatten it, or the background to reset {meta.label}.
      </p>
    </div>
  );
}
