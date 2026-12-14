"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Check, Plus, Video, X } from "lucide-react";
import { useRef } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { importFiles, removeItem, selectItem } from "./actions";
import { useStudio } from "./store";
import { SPRING } from "./motion/spring";
import { useShake } from "./motion/useShake";

/** Darkroom filmstrip — #12 skeleton shimmer while decoding, crisp reveal on ready. */
export function Filmstrip({ orientation = "vertical" }: { orientation?: "vertical" | "horizontal" }) {
  const items = useStudio((s) => s.items);
  const activeId = useStudio((s) => s.activeId);
  const pulse = useStudio((s) => s.invalidPulse);
  const input = useRef<HTMLInputElement>(null);
  const addRef = useShake<HTMLButtonElement>(pulse);
  const horizontal = orientation === "horizontal";

  return (
    <div className={cn("flex gap-2", horizontal ? "flex-row overflow-x-auto pb-1" : "flex-col")}>
      <div className={cn("grid gap-2", horizontal ? "auto-cols-[72px] grid-flow-col" : "grid-cols-3")}>
        <AnimatePresence initial={false}>
          {items.map((it) => (
            <motion.div
              key={it.id}
              layout
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={SPRING}
              className="group relative aspect-square"
            >
              {it.status === "decoding" ? (
                <Skeleton className="kroma-skeleton size-full rounded-md" />
              ) : (
                <button
                  type="button"
                  onClick={() => selectItem(it.id)}
                  disabled={it.status !== "ready"}
                  aria-label={`Open ${it.name}`}
                  aria-current={activeId === it.id}
                  className={cn(
                    "relative size-full overflow-hidden rounded-md border border-border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                    activeId === it.id && "border-accent-gold ring-1 ring-accent-gold",
                    it.status === "error" && "border-destructive/60",
                  )}
                >
                  {it.thumb ? (
                    <motion.img
                      src={it.thumb}
                      alt=""
                      draggable={false}
                      initial={{ opacity: 0, filter: "blur(10px)", scale: 1.08 }}
                      animate={{ opacity: 1, filter: "blur(0px)", scale: 1 }}
                      transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                      className="size-full object-cover"
                    />
                  ) : (
                    <span className="grid size-full place-items-center text-destructive">
                      <AlertTriangle className="size-4" />
                    </span>
                  )}
                  {it.kind === "video" && (
                    <span className="absolute bottom-1 left-1 grid size-4 place-items-center rounded-sm bg-black/60 text-white">
                      <Video className="size-2.5" />
                    </span>
                  )}
                  {it.exportedAt && (
                    <span className="absolute right-1 bottom-1 grid size-4 place-items-center rounded-full bg-accent-gold text-accent-gold-foreground">
                      <Check className="size-2.5" strokeWidth={3} />
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                aria-label={`Remove ${it.name}`}
                onClick={() => removeItem(it.id)}
                className="absolute -top-1.5 -right-1.5 hidden size-5 place-items-center rounded-full border border-border bg-popover text-muted-foreground shadow-sm group-hover:grid hover:text-foreground focus-visible:grid"
              >
                <X className="size-3" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
        <motion.button
          ref={addRef}
          type="button"
          layout
          transition={SPRING}
          onClick={() => input.current?.click()}
          aria-label="Add media"
          className="grid aspect-square place-items-center rounded-md border border-dashed border-border text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
        >
          <Plus className="size-4" />
        </motion.button>
      </div>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept="image/*,video/*,.heic,.heif,.dng,.cube,.json"
        onChange={(e) => {
          if (e.target.files) importFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}
