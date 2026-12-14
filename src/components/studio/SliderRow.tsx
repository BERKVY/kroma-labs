"use client";

import { memo } from "react";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { NumberPop } from "./motion/NumberPop";

export interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  /** Paints the track with a gradient (e.g. temperature blue→amber). */
  trackGradient?: string;
  hint?: string;
  className?: string;
}

const defaultFmt = (v: number) => (Math.abs(v) < 0.005 ? "0" : v.toFixed(0));

export const SliderRow = memo(function SliderRow({
  label,
  value,
  min,
  max,
  step,
  defaultValue = 0,
  onChange,
  format = defaultFmt,
  trackGradient,
  hint,
  className,
}: SliderRowProps) {
  const changed = Math.abs(value - defaultValue) > step / 2;
  return (
    <div className={cn("group/row flex flex-col gap-1.5 py-1", className)}>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          title={`Double-click to reset ${label}`}
          onDoubleClick={() => onChange(defaultValue)}
          className={cn(
            "text-left text-[12px] tracking-tight text-muted-foreground transition-colors select-none hover:text-foreground",
            changed && "text-foreground",
          )}
        >
          {label}
          {hint && <span className="ml-1.5 font-mono text-[9px] tracking-wider text-muted-foreground/70 uppercase">{hint}</span>}
        </button>
        <button
          type="button"
          aria-label={`Reset ${label}`}
          onClick={() => onChange(defaultValue)}
          className={cn(
            "min-w-12 rounded px-1 text-right text-[11px] text-muted-foreground transition-colors hover:bg-muted",
            changed && "text-accent-gold",
          )}
        >
          <NumberPop value={value} format={format} pop={false} />
        </button>
      </div>
      <div className="relative">
        {trackGradient && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full opacity-70"
            style={{ background: trackGradient }}
          />
        )}
        <Slider
          aria-label={label}
          className={cn("kroma-slider py-1.5", trackGradient && "[&_[data-slot=slider-range]]:bg-transparent [&_[data-slot=slider-track]]:bg-transparent")}
          min={min}
          max={max}
          step={step}
          value={[value]}
          onValueChange={(v) => onChange(v[0])}
        />
      </div>
    </div>
  );
});
