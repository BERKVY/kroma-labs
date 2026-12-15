"use client";

import { useEffect, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { hydrate, importFiles } from "./actions";
import { store, useStudio } from "./store";
import { TopBar } from "./TopBar";
import { Filmstrip } from "./Filmstrip";
import { PresetStack } from "./PresetStack";
import { LutLibrary } from "./LutLibrary";
import { CanvasViewport } from "./CanvasViewport";
import { Histogram } from "./Histogram";
import { ControlPanel } from "./ControlPanel";
import { DeliveryWizard } from "./DeliveryWizard";
import { Telemetry } from "./Telemetry";
import { MobileDock } from "./MobileDock";
import { IgDeliveryModal } from "./IgDeliveryModal";
import { Confetti } from "./motion/Confetti";
import { DeviceHub } from "./DeviceHub";
import { LabsDrawer } from "./LabsPanel";
import { ChangelogModal } from "./ChangelogModal";
import { CarouselDialog } from "./CarouselDialog";
import { SendToPhone } from "./SendToPhone";
import { connectBridge } from "./bridgeClient";
import { ensureIsolation } from "./isolation";
import { checkResumable, filesFromClipboard, filesFromDataTransfer } from "./folderWatch";
import { restoreWorkspace, startAutoSave } from "./persistence";

let booted = false;

function useMediaQuery(q: string) {
  const [match, setMatch] = useState<boolean | null>(null);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setMatch(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [q]);
  return match;
}

const setView = (patch: Partial<ReturnType<typeof store.get>["view"]>) =>
  store.set((s) => ({ view: { ...s.view, ...patch } }));

export function Studio({ changelog }: { changelog: string }) {
  const desktop = useMediaQuery("(min-width: 1024px)");
  const confetti = useStudio((s) => s.confettiPulse);
  const [dragging, setDragging] = useState(false);

  // Boot: presets → crash recovery → auto-save → Wi-Fi bridge → folder resume.
  useEffect(() => {
    hydrate();
    const stopSave = startAutoSave();
    if (!booted) {
      booted = true; // StrictMode runs effects twice in dev — restore exactly once
      ensureIsolation(); // static build only; may reload once, so before anything slow
      restoreWorkspace();
      checkResumable();
    }
    const stopBridge = connectBridge();
    return () => {
      stopSave();
      stopBridge();
    };
  }, []);

  // Channel 3: Ctrl/⌘+V anywhere pastes images / screenshots into the filmstrip.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = filesFromClipboard(e);
      if (!files.length) return; // plain text paste into inputs stays untouched
      e.preventDefault();
      importFiles(files, "paste");
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // Keyboard: hold "\" to peek original, hold Alt/Option for the sharpening mask.
  useEffect(() => {
    const editable = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const down = (e: KeyboardEvent) => {
      if (editable(e.target)) return;
      if (e.key === "\\" && !e.repeat) setView({ peek: true });
      if (e.key === "Alt") {
        e.preventDefault();
        if (!store.get().view.altHeld) setView({ altHeld: true });
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "\\") setView({ peek: false });
      if (e.key === "Alt") setView({ altHeld: false });
    };
    const blur = () => setView({ peek: false, altHeld: false });
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // Global drag & drop.
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      depth++;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => e.preventDefault();
    const drop = async (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (!e.dataTransfer) return;
      // Whole folders / batches: flatten directory entries before importing.
      const files = await filesFromDataTransfer(e.dataTransfer);
      if (files.length) importFiles(files);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <TopBar />

      {desktop !== false ? (
        <div className={cn("grid min-h-0 flex-1 grid-cols-[264px_minmax(0,1fr)_340px] xl:grid-cols-[288px_minmax(0,1fr)_360px]", desktop === null && "invisible")}>
          {/* Left: filmstrip, presets, LUTs */}
          <aside className="flex min-h-0 flex-col border-r border-hairline bg-panel">
            <ScrollArea className="min-h-0 flex-1">
              <div className="flex flex-col gap-5 p-4">
                <section className="flex flex-col gap-2">
                  <h3 className="font-mono text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">Filmstrip</h3>
                  <Filmstrip />
                </section>
                <Separator />
                <PresetStack />
                <Separator />
                <LutLibrary />
              </div>
            </ScrollArea>
          </aside>

          {/* Center: canvas */}
          <main className="flex min-h-0 min-w-0 flex-col">
            <CanvasViewport />
          </main>

          {/* Right: histogram, controls, delivery */}
          <aside className="flex min-h-0 flex-col border-l border-hairline bg-panel">
            <ScrollArea className="min-h-0 flex-1">
              <div className="flex flex-col gap-5 p-4">
                <Histogram />
                <ControlPanel />
                <Separator />
                <DeliveryWizard />
                <Separator />
                <section className="flex flex-col gap-2">
                  <h3 className="font-mono text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">Telemetry</h3>
                  <Telemetry />
                </section>
              </div>
            </ScrollArea>
          </aside>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <CanvasViewport />
          <MobileDock />
        </div>
      )}

      <IgDeliveryModal />
      <DeviceHub />
      <LabsDrawer />
      <CarouselDialog />
      <SendToPhone />
      <ChangelogModal markdown={changelog} />
      <Confetti pulse={confetti} />

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-[80] grid place-items-center bg-background/70 backdrop-blur-sm">
          <div className="rounded-2xl border border-dashed border-accent-gold px-10 py-8 text-center">
            <p className="text-lg font-semibold">Release to import</p>
            <p className="mt-1 font-mono text-[11px] tracking-wider text-muted-foreground">PHOTOS · HEIC · DNG · VIDEO · FOLDERS · .CUBE · PRESETS</p>
          </div>
        </div>
      )}
    </div>
  );
}
