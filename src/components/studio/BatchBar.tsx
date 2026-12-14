"use client";

import { AnimatePresence, motion } from "framer-motion";
import { CopyCheck, FileArchive, Layers, ListChecks, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { clearSelection, exportBatch, selectAll, syncGrade } from "./actions";
import { store, useStudio } from "./store";
import { NumberPop } from "./motion/NumberPop";
import { SPRING } from "./motion/spring";
import { SpringCheckbox } from "./motion/SpringCheckbox";

/** Lightroom-style Sync + batch .zip delivery for the filmstrip queue. */
export function BatchBar({ compact = false }: { compact?: boolean }) {
  const count = useStudio((s) => s.items.filter((i) => i.status === "ready").length);
  const sel = useStudio((s) => s.selectedIds.length);
  const working = useStudio((s) => s.job.status === "working");
  const zip = useStudio((s) => s.zipBatch);
  if (count < 2) return null;

  if (compact)
    return (
      <div className="flex items-center gap-1.5">
        <span className="flex items-center gap-1 font-mono text-[10px] tracking-wider text-muted-foreground tabular-nums">
          <Layers className="size-3" />
          {sel ? `${sel} SEL` : count}
        </span>
        <Button variant="outline" size="sm" className="ml-auto h-7 text-[11px]" disabled={working} onClick={() => syncGrade(sel ? "selected" : "all")}>
          <CopyCheck className="size-3" /> Sync {sel ? "sel." : "all"}
        </Button>
        <Button size="sm" className="h-7 text-[11px]" disabled={working} onClick={() => exportBatch(sel ? "selected" : "all")}>
          <FileArchive className="size-3" /> {sel ? `Export ${sel}` : "Export all"}
          {zip ? " .zip" : ""}
        </Button>
      </div>
    );

  return (
    <motion.div layout transition={SPRING} className="flex flex-col gap-1.5 rounded-lg border border-border p-2">
      <div className="flex items-center gap-1.5 font-mono text-[10px] tracking-wider text-muted-foreground">
        <Layers className="size-3" />
        <AnimatePresence mode="popLayout" initial={false}>
          {sel ? (
            <motion.span key="sel" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} className="tabular-nums">
              <NumberPop value={sel} /> SELECTED
            </motion.span>
          ) : (
            <motion.span key="all" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} className="tabular-nums">
              {count} FRAMES{compact ? "" : " · CTRL/⌘-CLICK TO SELECT"}
            </motion.span>
          )}
        </AnimatePresence>
        <span className="ml-auto flex gap-0.5">
          <button type="button" className="rounded p-0.5 hover:text-foreground" aria-label="Select all frames" title="Select all" onClick={selectAll}>
            <ListChecks className="size-3.5" />
          </button>
          {sel > 0 && (
            <button type="button" className="rounded p-0.5 hover:text-foreground" aria-label="Clear selection" title="Clear selection" onClick={clearSelection}>
              <X className="size-3.5" />
            </button>
          )}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 text-[11px]" disabled={working}>
              <CopyCheck className="size-3" /> Sync grade
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel className="text-[11px]">Copy the open frame&apos;s grade to…</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!sel} onSelect={() => syncGrade("selected")}>
              Selected frames ({sel})
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => syncGrade("all")}>All frames ({count - 1})</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="sm"
          className="h-7 text-[11px]"
          disabled={working}
          onClick={() => exportBatch(sel ? "selected" : "all")}
          title={zip ? "Export with each frame's grade, packed as one .zip" : "Export and download each file"}
        >
          <FileArchive className="size-3" />
          {sel ? `Export ${sel}` : "Export all"}
          {zip ? " .zip" : ""}
        </Button>
      </div>
      <SpringCheckbox
        checked={zip}
        onChange={(v) => store.set({ zipBatch: v })}
        label="Pack batch as .zip"
        className="text-[11px]"
      />
    </motion.div>
  );
}
