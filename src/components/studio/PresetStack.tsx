"use client";

import { fallbackThumb } from "@/engine/fallback2d";
import { motion } from "framer-motion";
import { Download, Ellipsis, FolderInput, Plus, RefreshCcw, Trash2, Wand2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Preset } from "@/engine/presets";
import { cn } from "@/lib/utils";
import {
  applyPreset,
  deletePreset,
  downloadPresets,
  importPresetsFile,
  resetParams,
  saveCurrentAsPreset,
  syncGradeToAll,
  toggleFavorite,
} from "./actions";
import { activeItem, getEngine, store, useStudio } from "./store";
import { LikeButton } from "./motion/LikeButton";
import { TiltCard } from "./motion/TiltCard";
import { SPRING } from "./motion/spring";

/** Renders each preset through the live engine on the current frame. */
function usePresetThumbs(presets: Preset[]) {
  const item = useStudio(activeItem);
  const lutId = useStudio((s) => s.activeLutId);
  const epoch = useStudio((s) => s.renderEpoch);
  const gpu = useStudio((s) => s.gpu);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!item || item.status !== "ready" || !item.source) return;
    const t = setTimeout(() => {
      const out: Record<string, string> = {};
      const lutMix = store.get().params.lutMix;
      const engine = getEngine();
      if (gpu === "ok" && engine?.hasSource && !engine.lost) {
        const s = 168 / Math.max(engine.srcW, engine.srcH);
        const w = Math.max(1, Math.round(engine.srcW * s));
        const h = Math.max(1, Math.round(engine.srcH * s));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d")!;
        try {
          for (const p of presets) {
            const img = engine.renderToImageData(w, h, { params: { ...p.params, lutMix } });
            ctx.putImageData(img, 0, 0);
            out[p.id] = c.toDataURL("image/jpeg", 0.8);
          }
        } catch {
          return; // context dropped mid-render: the restore bumps the epoch again
        }
      } else {
        for (const p of presets) out[p.id] = fallbackThumb(item.source!, item.width, item.height, p.params);
      }
      setThumbs(out);
    }, 120);
    return () => clearTimeout(t);
  }, [item, presets, lutId, epoch, gpu]);
  return thumbs;
}

export function PresetStack() {
  const presets = useStudio((s) => s.presets);
  const favorites = useStudio((s) => s.favorites);
  const item = useStudio(activeItem);
  const thumbs = usePresetThumbs(presets);
  const deck = presets.filter((p) => p.builtIn).slice(0, 6);
  const sorted = useMemo(
    () => [...presets].sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id))),
    [presets, favorites],
  );

  return (
    <div className="flex flex-col gap-4">
      {/* #9 Card Stack Hover — editorial deck fans apart */}
      <motion.div initial="rest" animate="rest" whileHover="fan" className="relative mx-auto h-[150px] w-full max-w-[236px]">
        {deck.map((p, i) => {
          const mid = (deck.length - 1) / 2;
          const o = i - mid;
          return (
            <motion.button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p)}
              disabled={!item}
              aria-label={`Apply ${p.name}`}
              variants={{
                rest: { x: o * 3, y: Math.abs(o) * 1.5, rotate: o * 1.6, scale: 1 - Math.abs(o) * 0.012 },
                fan: { x: o * 34, y: Math.abs(o) * 6, rotate: o * 7, scale: 1 },
              }}
              whileHover={{ y: -14, scale: 1.06, zIndex: 20 }}
              transition={SPRING}
              style={{ zIndex: 10 - Math.abs(Math.round(o)), transformOrigin: "50% 120%" }}
              className="absolute top-2 left-1/2 -ml-[46px] h-[128px] w-[92px] overflow-hidden rounded-lg border border-border bg-panel text-left shadow-[0_10px_30px_-12px_rgba(0,0,0,0.5)] disabled:cursor-default"
            >
              <div className="h-[92px] w-full bg-muted">
                {thumbs[p.id] ? (
                  <img src={thumbs[p.id]} alt="" className="size-full object-cover" draggable={false} />
                ) : (
                  <div className="kroma-skeleton size-full" />
                )}
              </div>
              <div className="px-1.5 pt-1">
                <p className="truncate text-[10px] font-medium leading-tight">{p.name}</p>
                <p className="truncate font-mono text-[8px] tracking-wider text-muted-foreground uppercase">{p.tag}</p>
              </div>
            </motion.button>
          );
        })}
      </motion.div>

      <div className="flex items-center justify-between">
        <h3 className="font-mono text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">Presets</h3>
        <div className="flex items-center gap-0.5">
          <SavePresetButton disabled={!item} />
          <PresetMenu />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {sorted.map((p) => (
          <TiltCard key={p.id} max={7} className="rounded-lg">
            <div
              role="button"
              tabIndex={item ? 0 : -1}
              aria-disabled={!item}
              onClick={() => item && applyPreset(p)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && item && applyPreset(p)}
              className={cn(
                "group/card relative overflow-hidden rounded-lg border border-border bg-panel outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                item ? "cursor-pointer" : "cursor-default opacity-70",
                item?.presetId === p.id && "border-accent-gold/70",
              )}
            >
              <div className="aspect-[4/3] w-full bg-muted">
                {thumbs[p.id] ? (
                  <img src={thumbs[p.id]} alt="" className="size-full object-cover" draggable={false} />
                ) : (
                  <div className="size-full bg-gradient-to-br from-muted to-background" />
                )}
              </div>
              <div className="flex items-center gap-1 py-1 pr-0.5 pl-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium">{p.name}</p>
                  <p className="truncate font-mono text-[9px] tracking-wider text-muted-foreground uppercase">{p.tag}</p>
                </div>
                <LikeButton active={favorites.includes(p.id)} onToggle={() => toggleFavorite(p.id)} />
              </div>
              {!p.builtIn && (
                <button
                  type="button"
                  aria-label={`Delete ${p.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    deletePreset(p.id);
                  }}
                  className="absolute top-1 right-1 hidden size-6 place-items-center rounded-md bg-black/55 text-white group-hover/card:grid focus-visible:grid"
                >
                  <Trash2 className="size-3" />
                </button>
              )}
            </div>
          </TiltCard>
        ))}
      </div>
    </div>
  );
}

function SavePresetButton({ disabled }: { disabled?: boolean }) {
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Save current grade as preset" disabled={disabled}>
          <Plus />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64">
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            saveCurrentAsPreset(name);
            setName("");
            setOpen(false);
          }}
        >
          <label htmlFor="preset-name" className="text-xs font-medium">
            Save current grade
          </label>
          <input
            id="preset-name"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Golden Hour Editorial"
            className="h-8 rounded-md border border-border bg-background px-2.5 text-[13px] outline-none focus:border-ring"
          />
          <Button type="submit" size="sm">
            Save preset
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function PresetMenu() {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Preset options">
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => syncGradeToAll()}>
              <RefreshCcw />
              Sync grade to all frames
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => resetParams()}>
              <Wand2 />
              Reset grade
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => downloadPresets()}>
              <Download />
              Export presets (.json)
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => fileRef.current?.click()}>
              <FolderInput />
              Import presets (.json)
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) importPresetsFile(f);
          e.target.value = "";
        }}
      />
    </>
  );
}
