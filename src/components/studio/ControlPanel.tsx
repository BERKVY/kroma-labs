"use client";

import { RotateCcw } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  COLOR_SLIDERS,
  DETAIL_SLIDERS,
  LIGHT_SLIDERS,
  OPTICS_SLIDERS,
  type GradeParams,
  type SliderSpec,
} from "@/engine/params";
import { resetParams, setParam } from "./actions";
import { useStudio, store, type ControlTab } from "./store";
import { SliderRow } from "./SliderRow";
import { HslMixer } from "./HslMixer";
import { ToneCurve } from "./ToneCurve";
import { LabsTools, MagicPolish } from "./LabsPanel";

const GRADIENTS: Partial<Record<keyof GradeParams, string>> = {
  temperature: "linear-gradient(90deg, #3b82f6, #a1a1aa 50%, #f59e0b)",
  tint: "linear-gradient(90deg, #22c55e, #a1a1aa 50%, #d946ef)",
};

function Group({ title, specs, resetKeys, footer }: { title: string; specs: SliderSpec[]; resetKeys?: (keyof GradeParams)[]; footer?: React.ReactNode }) {
  const params = useStudio((s) => s.params);
  return (
    <section className="flex flex-col gap-1">
      <header className="flex items-center justify-between pb-1">
        <h3 className="font-mono text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">{title}</h3>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Reset ${title}`}
          onClick={() => resetParams(resetKeys ?? specs.map((s) => s.key))}
          className="size-6 text-muted-foreground"
        >
          <RotateCcw />
        </Button>
      </header>
      {specs.map((s) => (
        <SliderRow
          key={s.key}
          label={s.label}
          value={params[s.key]}
          min={s.min}
          max={s.max}
          step={s.step}
          defaultValue={s.key === "grainSize" ? 25 : 0}
          format={s.fmt}
          trackGradient={GRADIENTS[s.key]}
          onChange={(v) => setParam(s.key, v)}
        />
      ))}
      {footer}
    </section>
  );
}

export function ControlPanel({ compact = false }: { compact?: boolean }) {
  const tab = useStudio((s) => s.tab);
  const hasLut = useStudio((s) => !!s.activeLutId);
  const lutMix = useStudio((s) => s.params.lutMix);

  return (
    <div className="flex flex-col gap-4">
    <MagicPolish />
    <Tabs value={tab} onValueChange={(v) => store.set({ tab: v as ControlTab })} className="flex flex-col gap-3">
      <TabsList className="grid h-8 w-full grid-cols-5">
        <TabsTrigger value="light" className="text-[11px]">Light</TabsTrigger>
        <TabsTrigger value="color" className="text-[11px]">Color</TabsTrigger>
        <TabsTrigger value="hsl" className="text-[11px]">HSL</TabsTrigger>
        <TabsTrigger value="curve" className="text-[11px]">Curve</TabsTrigger>
        <TabsTrigger value="detail" className="text-[11px]">Detail</TabsTrigger>
      </TabsList>

      <TabsContent value="light" className="mt-0">
        <Group title="Light" specs={LIGHT_SLIDERS} />
      </TabsContent>

      <TabsContent value="color" className="mt-0 flex flex-col gap-4">
        <Group title="White Balance & Color" specs={COLOR_SLIDERS} />
        {hasLut && (
          <>
            <Separator />
            <SliderRow
              label="LUT Intensity"
              hint=".cube"
              value={lutMix}
              min={0}
              max={100}
              step={1}
              defaultValue={100}
              format={(v) => `${v.toFixed(0)}%`}
              onChange={(v) => setParam("lutMix", v)}
            />
          </>
        )}
      </TabsContent>

      <TabsContent value="hsl" className="mt-0">
        <HslMixer />
      </TabsContent>

      <TabsContent value="curve" className="mt-0">
        <ToneCurve />
      </TabsContent>

      <TabsContent value="detail" className="mt-0 flex flex-col gap-4">
        <Group
          title="Detail"
          specs={DETAIL_SLIDERS}
          footer={
            !compact && (
              <p className="pt-1 text-[11px] leading-relaxed text-muted-foreground">
                Hold <kbd className="rounded border border-border px-1 font-mono text-[10px]">Alt</kbd> /{" "}
                <kbd className="rounded border border-border px-1 font-mono text-[10px]">⌥</kbd> to preview the edge mask in black &amp; white.
              </p>
            )
          }
        />
        <Separator />
        <Group title="Optics & Film" specs={OPTICS_SLIDERS} />
      </TabsContent>
    </Tabs>
    <Separator />
    <LabsTools />
    </div>
  );
}
