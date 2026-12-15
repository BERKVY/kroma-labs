"use client";

/**
 * 🧪 KROMA LABS — Magic Polish card, per-tool Labs controls and the
 * BETA / WIP drawer with the "Promote to Core" flow.
 */
import { motion } from "framer-motion";
import { Brush, Compass, Eraser, FlaskConical, Grid3x3, Lamp, Moon, Sparkles, Sun, Wand2, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { LAB_FEATURES, labById, type LabId, type LabStage } from "@/config/featureFlags";
import { detectHorizon } from "@/engine/horizon";
import { cn } from "@/lib/utils";
import { commitParams, setParam } from "./actions";
import { clearMask, demoteLab, hasMask, labEnabled, labStage, promoteLab, setLabEnabled } from "./labs";
import { activeItem, store, useStudio } from "./store";
import { SliderRow } from "./SliderRow";
import { notify } from "./motion/MotionToast";
import { SPRING } from "./motion/spring";

export function StageBadge({ stage, className }: { stage: LabStage; className?: string }) {
  if (stage === "core") return null;
  return (
    <Badge
      aria-label={stage === "beta" ? "Beta feature" : "Work in progress feature"}
      className={cn(
        "h-4 px-1 font-mono text-[8.5px] tracking-wider",
        stage === "beta" ? "bg-amber-500/90 text-black" : "bg-cyan-400/90 text-black",
        className,
      )}
    >
      {stage === "beta" ? "BETA" : "WIP"}
    </Badge>
  );
}

const useLab = (id: LabId) => {
  const on = useStudio((s) => labEnabled(s, id));
  const stage = useStudio((s) => labStage(s, id));
  return { on, stage };
};

const commit = () => commitParams();

// ------------------------------------------------------------ Magic Polish --
export function MagicPolish() {
  const { on } = useLab("magicPolish");
  const polish = useStudio((s) => s.params.polish);
  const item = useStudio(activeItem);
  if (!on) return null;
  const active = polish > 0;
  return (
    <section aria-label="Magic Polish" className="flex flex-col gap-2 rounded-xl border border-border bg-background/40 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <Button
          size="sm"
          variant={active ? "secondary" : "default"}
          className="h-8 gap-1.5"
          disabled={!item}
          aria-pressed={active}
          onClick={() => {
            setParam("polish", active ? 0 : 65);
            commit();
          }}
        >
          <motion.span animate={{ rotate: active ? 20 : 0 }} transition={SPRING} className="inline-flex">
            <Wand2 className="size-4" />
          </motion.span>
          Magic Polish
        </Button>
        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{polish.toFixed(0)}%</span>
      </div>
      <Slider
        aria-label="Magic Polish strength"
        min={0}
        max={100}
        step={1}
        value={[polish]}
        disabled={!item}
        onValueChange={([v]) => setParam("polish", v)}
        onValueCommit={commit}
      />
      <p className="text-[10.5px] leading-snug text-muted-foreground">Highlights recovered · shadows lifted · skin-safe colour · micro-contrast.</p>
    </section>
  );
}

// ----------------------------------------------------------- Labs controls --
function ToolHeader({ id, icon }: { id: LabId; icon: React.ReactNode }) {
  const stage = useStudio((s) => labStage(s, id));
  return (
    <header className="flex items-center gap-1.5 pb-0.5">
      <span className="text-muted-foreground">{icon}</span>
      <h4 className="text-[12px] font-medium">{labById(id).name}</h4>
      <StageBadge stage={stage} />
    </header>
  );
}

function ParamSlider({ k, label, min = 0, max = 100, def = 0, fmt }: { k: "halation" | "halationThreshold" | "halationRadius" | "denoise" | "skinSmooth" | "heal" | "straighten" | "castFix" | "neonTame"; label: string; min?: number; max?: number; def?: number; fmt?: (v: number) => string }) {
  const v = useStudio((s) => s.params[k]);
  return (
    <SliderRow
      label={label}
      value={v}
      min={min}
      max={max}
      step={k === "straighten" ? 0.1 : 1}
      defaultValue={def}
      format={fmt}
      onChange={(x) => {
        setParam(k, x);
        commit();
      }}
    />
  );
}

export function LabsTools() {
  const halation = useLab("halation").on;
  const denoise = useLab("denoise").on;
  const brushOn = useLab("skinBrush").on;
  const horizon = useLab("horizon").on;
  const cast = useLab("castFix").on;
  const neon = useLab("neonTame").on;
  const any = halation || denoise || brushOn || horizon || cast || neon;
  const isVideo = useStudio((st) => activeItem(st)?.kind === "video");

  return (
    <section aria-label="Labs tools" className="flex flex-col gap-3">
      <header className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 font-mono text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">
          <FlaskConical className="size-3.5" />
          Labs tools
        </h3>
        <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={() => store.set({ labsOpen: true })}>
          Manage
        </Button>
      </header>
      {!any && <p className="text-[11px] text-muted-foreground">Turn on BETA / WIP tools in 🧪 KROMA Labs.</p>}
      {any && isVideo && (
        <p className="text-[10.5px] leading-snug text-amber-600 dark:text-amber-400/90">
          Video export bakes colour only — halation, denoise, brush and straighten preview here but are not encoded.
        </p>
      )}
      {halation && (
        <div className="flex flex-col">
          <ToolHeader id="halation" icon={<Sun className="size-3.5" />} />
          <ParamSlider k="halation" label="Intensity" />
          <ParamSlider k="halationThreshold" label="Threshold" def={72} />
          <ParamSlider k="halationRadius" label="Radius" def={40} />
        </div>
      )}
      {denoise && (
        <div className="flex flex-col">
          <ToolHeader id="denoise" icon={<Moon className="size-3.5" />} />
          <ParamSlider k="denoise" label="Strength" />
        </div>
      )}
      {cast && (
        <div className="flex flex-col">
          <ToolHeader id="castFix" icon={<Lamp className="size-3.5" />} />
          <ParamSlider k="castFix" label="Neutralise light" />
        </div>
      )}
      {neon && (
        <div className="flex flex-col">
          <ToolHeader id="neonTame" icon={<Zap className="size-3.5" />} />
          <ParamSlider k="neonTame" label="Tame LED light" />
        </div>
      )}
      {brushOn && <BrushTool />}
      {horizon && <HorizonTool />}
    </section>
  );
}

function BrushTool() {
  const brush = useStudio((s) => s.brush);
  const item = useStudio(activeItem);
  useStudio((s) => s.brushEpoch);
  const painted = item ? hasMask(item.id) : false;
  const setBrush = (patch: Partial<typeof brush>) => store.set((s) => ({ brush: { ...s.brush, ...patch } }));
  return (
    <div className="flex flex-col gap-1.5">
      <ToolHeader id="skinBrush" icon={<Brush className="size-3.5" />} />
      <ToggleGroup
        type="single"
        size="sm"
        variant="outline"
        value={brush.mode}
        onValueChange={(v) => v && setBrush({ mode: v as typeof brush.mode })}
        aria-label="Brush mode"
        className="w-full"
      >
        <ToggleGroupItem value="off" className="h-7 flex-1 text-[11px]">Off</ToggleGroupItem>
        <ToggleGroupItem value="smooth" className="h-7 flex-1 text-[11px]">Smooth</ToggleGroupItem>
        <ToggleGroupItem value="heal" className="h-7 flex-1 text-[11px]">Heal</ToggleGroupItem>
        <ToggleGroupItem value="erase" className="h-7 flex-1 text-[11px]" aria-label="Erase mask">
          <Eraser className="size-3.5" />
        </ToggleGroupItem>
      </ToggleGroup>
      <SliderRow
        label="Brush size"
        value={brush.size * 100}
        min={0.5}
        max={12}
        step={0.5}
        defaultValue={3}
        format={(v) => `${v.toFixed(1)}%`}
        onChange={(v) => setBrush({ size: v / 100 })}
      />
      <ParamSlider k="skinSmooth" label="Smooth strength" def={50} />
      <ParamSlider k="heal" label="Heal strength" def={100} />
      <div className="flex items-center justify-between">
        <span className="text-[10.5px] text-muted-foreground">{brush.mode === "off" ? "Pick Smooth or Heal, then paint on the photo." : "Painting — drag on the photo."}</span>
        <Button variant="ghost" size="sm" className="h-6 text-[11px]" disabled={!painted} onClick={() => item && clearMask(item.id)}>
          Clear mask
        </Button>
      </div>
    </div>
  );
}

function HorizonTool() {
  const item = useStudio(activeItem);
  const grid = useStudio((s) => s.view.grid);
  const mode = useStudio((s) => s.view.gridMode);
  const [busy, setBusy] = useState(false);
  const autoLevel = () => {
    if (!item?.source) return;
    setBusy(true);
    try {
      const s = 512 / Math.max(item.width, item.height);
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(item.width * s));
      c.height = Math.max(1, Math.round(item.height * s));
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.imageSmoothingQuality = "high"; // aliased edges from a 12 MP frame hide small tilts
      ctx.drawImage(item.source as CanvasImageSource, 0, 0, c.width, c.height);
      const r = detectHorizon(ctx.getImageData(0, 0, c.width, c.height));
      if (r.confidence < 0.15) {
        notify.info("No clear horizon found — level it by hand");
      } else {
        const a = Math.max(-20, Math.min(20, Math.round(r.angle * 10) / 10));
        setParam("straighten", a);
        commit();
        notify.success(`Levelled ${a > 0 ? "+" : ""}${a.toFixed(1)}° · confidence ${(r.confidence * 100).toFixed(0)}%`);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <ToolHeader id="horizon" icon={<Compass className="size-3.5" />} />
      <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={!item || busy} onClick={autoLevel}>
        <Sparkles data-icon="inline-start" />
        Auto-level horizon
      </Button>
      <ParamSlider k="straighten" label="Straighten" min={-20} max={20} fmt={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}°`} />
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Grid3x3 className="size-3.5" />
          Composition overlay
        </span>
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={grid ? mode : "off"}
          onValueChange={(v) => {
            if (!v) return;
            store.set((s) => ({ view: { ...s.view, grid: v !== "off", gridMode: v === "golden" ? "golden" : "thirds" } }));
          }}
          aria-label="Composition overlay"
        >
          <ToggleGroupItem value="off" className="h-6 px-1.5 text-[10px]">Off</ToggleGroupItem>
          <ToggleGroupItem value="thirds" className="h-6 px-1.5 text-[10px]">Thirds</ToggleGroupItem>
          <ToggleGroupItem value="golden" className="h-6 px-1.5 text-[10px]">Golden</ToggleGroupItem>
        </ToggleGroup>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ drawer --
function useIsMobile() {
  const [m, setM] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(max-width: 767px)");
    const on = () => setM(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return m;
}

export function LabsDrawer() {
  const open = useStudio((s) => s.labsOpen);
  const labs = useStudio((s) => s.labs);
  const mobile = useIsMobile();
  return (
    <Drawer open={open} onOpenChange={(v) => store.set({ labsOpen: v })} direction={mobile ? "bottom" : "right"}>
      <DrawerContent aria-label="KROMA Labs" className="data-[vaul-drawer-direction=right]:sm:max-w-md">
        <DrawerHeader>
          <DrawerTitle className="flex items-center gap-2 font-mono text-[13px] tracking-[0.14em]">🧪 KROMA LABS (BETA / WIP)</DrawerTitle>
          <DrawerDescription className="text-[12px]">
            Everyday creator tools, shipped early. <span className="text-amber-500">BETA</span> = solid, still tuning ·{" "}
            <span className="text-cyan-500">WIP</span> = rough edges. Promote the ones you rely on.
          </DrawerDescription>
        </DrawerHeader>
        <div className="flex flex-col gap-2.5 overflow-y-auto px-4 pb-6">
          {LAB_FEATURES.map((f) => {
            const stage = labStage({ labs }, f.id);
            const on = labEnabled({ labs }, f.id);
            const promoted = !!labs.promoted[f.id];
            return (
              <article
                key={f.id}
                aria-label={f.name}
                className={cn("flex flex-col gap-2 rounded-xl border p-3", on ? "border-border bg-background/50" : "border-dashed border-border/70")}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-col gap-1">
                    <span className="flex items-center gap-1.5 text-[13px] font-medium">
                      {f.name}
                      <StageBadge stage={stage} />
                      {stage === "core" && <span className="font-mono text-[9px] tracking-wider text-muted-foreground">CORE</span>}
                    </span>
                    <span className="text-[11.5px] leading-snug text-muted-foreground">{f.summary}</span>
                  </div>
                  <Switch checked={on} onCheckedChange={(v) => setLabEnabled(f.id, v)} aria-label={`Enable ${f.name}`} />
                </div>
                <p className="text-[11px] leading-snug text-muted-foreground italic">{f.pain}</p>
                {f.stage !== "core" && (
                  <div className="flex items-center gap-2">
                    {promoted ? (
                      <>
                        <span className="font-mono text-[10px] tracking-wider text-emerald-500">PROMOTED · TAG REMOVED</span>
                        <Button variant="ghost" size="sm" className="ml-auto h-6 text-[11px]" onClick={() => demoteLab(f.id)}>
                          Undo
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px]"
                        disabled={!on}
                        onClick={() => {
                          promoteLab(f.id);
                          notify.success(`${f.name} promoted to core`);
                        }}
                      >
                        Promote to Core (Remove Tag)
                      </Button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
          <p className="pt-1 font-mono text-[10px] leading-relaxed text-muted-foreground">
            Choices are saved on this device. Shipping defaults live in src/config/featureFlags.ts.
          </p>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
