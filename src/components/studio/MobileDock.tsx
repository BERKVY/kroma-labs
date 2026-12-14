"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { GalleryHorizontal, Info, MonitorSmartphone, SlidersHorizontal, Send, Sparkles } from "lucide-react";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { exportActive } from "./actions";
import { activeItem, store, useStudio } from "./store";
import { ControlPanel } from "./ControlPanel";
import { DeliveryWizard } from "./DeliveryWizard";
import { PresetStack } from "./PresetStack";
import { LutLibrary } from "./LutLibrary";
import { Histogram } from "./Histogram";
import { Telemetry } from "./Telemetry";
import { Filmstrip } from "./Filmstrip";
import { ShimmerButton } from "./motion/ShimmerButton";
import { TextSwap } from "./motion/TextSwap";
import { SPRING } from "./motion/spring";

type Sheet = "looks" | "adjust" | "deliver" | "info";
const TABS: { key: Sheet; label: string; icon: typeof Sparkles }[] = [
  { key: "looks", label: "Looks", icon: GalleryHorizontal },
  { key: "adjust", label: "Adjust", icon: SlidersHorizontal },
  { key: "deliver", label: "Deliver", icon: Send },
  { key: "info", label: "Info", icon: Info },
];

/** Mobile / tablet: thumb-reachable dock + vaul bottom sheet. */
export function MobileDock() {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const item = useStudio(activeItem);
  const job = useStudio((s) => s.job);
  const label = job.status === "working" ? "Encoding sRGB…" : job.status === "done" ? "Exported" : "Smart Export";

  return (
    <>
      <div className="shrink-0 border-t border-hairline bg-panel px-3 pt-2 pb-[max(env(safe-area-inset-bottom),10px)]">
        <div className="mb-2">
          <Filmstrip orientation="horizontal" />
        </div>
        <div className="flex items-center gap-2">
          <nav className="flex flex-1 items-center justify-between" aria-label="Studio panels">
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              transition={SPRING}
              onClick={() => store.set({ hubOpen: true })}
              className="flex min-w-12 flex-col items-center gap-0.5 rounded-lg px-1.5 py-1.5 text-muted-foreground"
            >
              <MonitorSmartphone className="size-[18px]" />
              <span className="text-[10px]">Import</span>
            </motion.button>
            {TABS.map(({ key, label: l, icon: Icon }) => (
              <motion.button
                key={key}
                type="button"
                whileTap={{ scale: 0.9 }}
                transition={SPRING}
                onClick={() => setSheet(key)}
                className={cn(
                  "flex min-w-12 flex-col items-center gap-0.5 rounded-lg px-1.5 py-1.5 text-muted-foreground",
                  sheet === key && "text-foreground",
                )}
              >
                <Icon className="size-[18px]" />
                <span className="text-[10px]">{l}</span>
              </motion.button>
            ))}
          </nav>
          <ShimmerButton
            className="h-11 px-4"
            disabled={!item || job.status === "working"}
            onClick={() => exportActive()}
          >
            <Sparkles className="size-4" />
            <TextSwap text={label} />
          </ShimmerButton>
        </div>
      </div>

      <Drawer open={sheet !== null} onOpenChange={(o) => !o && setSheet(null)}>
        <DrawerContent className="max-h-[78dvh] bg-panel">
          <DrawerHeader className="pb-1">
            <DrawerTitle className="font-mono text-[11px] tracking-[0.16em] uppercase">
              {TABS.find((t) => t.key === sheet)?.label}
            </DrawerTitle>
            <DrawerDescription className="sr-only">Studio controls</DrawerDescription>
          </DrawerHeader>
          <ScrollArea className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
            {sheet === "looks" && (
              <div className="flex flex-col gap-6">
                <PresetStack />
                <LutLibrary />
              </div>
            )}
            {sheet === "adjust" && <ControlPanel compact />}
            {sheet === "deliver" && <DeliveryWizard />}
            {sheet === "info" && (
              <div className="flex flex-col gap-5">
                <Histogram />
                <Telemetry />
              </div>
            )}
          </ScrollArea>
        </DrawerContent>
      </Drawer>
    </>
  );
}
