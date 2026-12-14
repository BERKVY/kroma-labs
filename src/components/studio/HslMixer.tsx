"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { HSL_CHANNELS } from "@/engine/params";
import { cn } from "@/lib/utils";
import { setHsl } from "./actions";
import { useStudio } from "./store";
import { SliderRow } from "./SliderRow";
import { SPRING } from "./motion/spring";

type Field = "h" | "s" | "l";
const FIELDS: { key: Field; label: string }[] = [
  { key: "h", label: "Hue" },
  { key: "s", label: "Saturation" },
  { key: "l", label: "Luminance" },
];
const signed = (v: number) => (v > 0 ? `+${v.toFixed(0)}` : v.toFixed(0));

export function HslMixer() {
  const hsl = useStudio((s) => s.params.hsl);
  const [field, setField] = useState<Field>("s");

  return (
    <div className="flex flex-col gap-3">
      <ToggleGroup
        type="single"
        size="sm"
        variant="outline"
        value={field}
        onValueChange={(v) => v && setField(v as Field)}
        className="w-full"
        aria-label="HSL property"
      >
        {FIELDS.map((f) => (
          <ToggleGroupItem key={f.key} value={f.key} className="h-7 flex-1 text-[11px]">
            {f.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {/* Mini spectrum overview */}
      <div className="grid grid-cols-8 gap-1" aria-hidden>
        {HSL_CHANNELS.map((c) => {
          const v = hsl[c.key][field];
          return (
            <div key={c.key} className="relative h-10 overflow-hidden rounded-sm bg-muted">
              <motion.div
                className="absolute inset-x-0 bottom-1/2 origin-bottom"
                style={{ background: c.swatch }}
                initial={false}
                animate={{ height: `${Math.max(0, v) / 2}%` }}
                transition={SPRING}
              />
              <motion.div
                className="absolute inset-x-0 top-1/2 origin-top opacity-60"
                style={{ background: c.swatch }}
                initial={false}
                animate={{ height: `${Math.max(0, -v) / 2}%` }}
                transition={SPRING}
              />
              <div className="absolute inset-x-0 top-1/2 h-px bg-foreground/20" />
            </div>
          );
        })}
      </div>

      <div className="flex flex-col">
        {HSL_CHANNELS.map((c) => (
          <div key={c.key} className="flex items-center gap-2.5">
            <span
              className={cn("mt-2 size-2.5 shrink-0 rounded-full ring-1 ring-foreground/10")}
              style={{ background: c.swatch }}
              aria-hidden
            />
            <SliderRow
              className="flex-1"
              label={c.label}
              value={hsl[c.key][field]}
              min={-100}
              max={100}
              step={1}
              format={signed}
              onChange={(v) => setHsl(c.key, field, v)}
              trackGradient={
                field === "h"
                  ? `linear-gradient(90deg, hsl(${c.hue - 30} 80% 55%), ${c.swatch}, hsl(${c.hue + 30} 80% 55%))`
                  : field === "s"
                    ? `linear-gradient(90deg, #8a8a8a, ${c.swatch})`
                    : `linear-gradient(90deg, #111, ${c.swatch}, #fff)`
              }
            />
          </div>
        ))}
      </div>
    </div>
  );
}
