"use client";
// #5 Gooey Plus Reveal — SVG feColorMatrix "goo" FAB for quick canvas tools.
import { AnimatePresence, motion } from "framer-motion";
import { Plus } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SPRING } from "./spring";

export interface FabAction {
  id: string;
  label: string;
  icon: ReactNode;
  active?: boolean;
  onSelect: () => void;
}

const STEP = 52;

export function GooeyFab({ actions, className }: { actions: FabAction[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const fid = useId().replace(/:/g, "");
  return (
    <div className={cn("relative size-12", className)}>
      <svg aria-hidden className="absolute size-0">
        <defs>
          <filter id={`goo-${fid}`}>
            <feGaussianBlur in="SourceGraphic" stdDeviation="7" result="blur" />
            <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -10" result="goo" />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>

      {/* Gooey blob layer (filtered) */}
      <div aria-hidden className="pointer-events-none absolute inset-0" style={{ filter: `url(#goo-${fid})` }}>
        {actions.map((a, i) => (
          <motion.span
            key={a.id}
            className="absolute top-1 left-1 size-10 rounded-full bg-foreground"
            initial={false}
            animate={{ y: open ? -(i + 1) * STEP : 0, scale: open ? 1 : 0.6 }}
            transition={{ ...SPRING, delay: open ? i * 0.04 : (actions.length - i) * 0.03 }}
          />
        ))}
        <span className="absolute inset-0 rounded-full bg-foreground" />
      </div>

      {/* Crisp icon layer */}
      <AnimatePresence>
        {open &&
          actions.map((a, i) => (
            <motion.button
              key={a.id}
              type="button"
              title={a.label}
              aria-label={a.label}
              aria-pressed={a.active}
              onClick={() => {
                a.onSelect();
              }}
              initial={{ y: 0, opacity: 0, scale: 0.6 }}
              animate={{ y: -(i + 1) * STEP, opacity: 1, scale: 1 }}
              exit={{ y: 0, opacity: 0, scale: 0.6 }}
              transition={{ ...SPRING, delay: i * 0.04 }}
              className={cn(
                "group absolute top-1 left-1 grid size-10 place-items-center rounded-full text-background focus-visible:ring-2 focus-visible:ring-accent-gold focus-visible:outline-none",
                a.active && "text-accent-gold",
              )}
            >
              {a.icon}
              <span className="pointer-events-none absolute right-12 rounded-md bg-popover px-2 py-1 text-[11px] whitespace-nowrap text-popover-foreground opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                {a.label}
              </span>
            </motion.button>
          ))}
      </AnimatePresence>
      <motion.button
        type="button"
        aria-label={open ? "Close quick tools" : "Open quick tools"}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        animate={{ rotate: open ? 135 : 0 }}
        whileTap={{ scale: 0.9 }}
        transition={SPRING}
        className="absolute inset-0 grid place-items-center rounded-full text-background focus-visible:ring-2 focus-visible:ring-accent-gold focus-visible:outline-none"
      >
        <Plus className="size-5" strokeWidth={2.25} />
      </motion.button>
    </div>
  );
}
