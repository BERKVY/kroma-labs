"use client";

import { Film, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { loadLutFile, setActiveLut, flagInvalid } from "./actions";
import { useStudio } from "./store";
import { useShake } from "./motion/useShake";

/** `.cube` LUT library — drag & drop any 3D LUT; sampled live as a 3D texture. */
export function LutLibrary() {
  const luts = useStudio((s) => s.luts);
  const activeId = useStudio((s) => s.activeLutId);
  const pulse = useStudio((s) => s.invalidPulse);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ref = useShake<HTMLDivElement>(pulse);

  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-mono text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">3D LUTs</h3>
      <div
        ref={ref}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          const files = Array.from(e.dataTransfer.files);
          const cubes = files.filter((f) => /\.cube$/i.test(f.name));
          if (!cubes.length) return flagInvalid("Only .cube 3D LUT files can be dropped here");
          cubes.forEach(loadLutFile);
        }}
        className={cn(
          "flex flex-col gap-1 rounded-lg border border-dashed border-border p-1.5 transition-colors",
          over && "border-accent-gold bg-accent-gold/5",
        )}
      >
        <button
          type="button"
          onClick={() => setActiveLut(null)}
          className={cn(
            "flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] text-muted-foreground hover:bg-muted",
            !activeId && "bg-muted text-foreground",
          )}
        >
          <span className="size-1.5 rounded-full bg-foreground/30" />
          No LUT
        </button>
        {luts.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => setActiveLut(l.id)}
            className={cn(
              "flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] hover:bg-muted",
              activeId === l.id && "bg-muted",
            )}
          >
            <Film className={cn("size-3.5 shrink-0", activeId === l.id ? "text-accent-gold" : "text-muted-foreground")} />
            <span className="flex-1 truncate">{l.name}</span>
            <span className="font-mono text-[9px] text-muted-foreground">{l.lut.size}³</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-[11px] text-muted-foreground hover:text-foreground"
        >
          <Upload className="size-3" />
          Drop or browse <span className="font-mono">.cube</span>
        </button>
      </div>
      <input
        ref={input}
        type="file"
        accept=".cube"
        multiple
        hidden
        onChange={(e) => {
          Array.from(e.target.files ?? []).forEach(loadLutFile);
          e.target.value = "";
        }}
      />
    </div>
  );
}
