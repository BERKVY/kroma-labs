"use client";
// #16 Dropdown Menu Morph — the trigger morphs into the menu via a shared layoutId.
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { Check, ChevronsUpDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SPRING } from "./spring";

export interface MorphOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
  icon?: ReactNode;
}

export function MorphSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className,
}: {
  value: T;
  options: MorphOption<T>[];
  onChange: (v: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <LayoutGroup id={id}>
      <div ref={ref} className={cn("relative h-10", className)}>
        <AnimatePresence initial={false}>
          {!open ? (
            <motion.button
              key="trigger"
              type="button"
              layoutId="morph-shell"
              transition={SPRING}
              aria-haspopup="listbox"
              aria-expanded={false}
              aria-label={ariaLabel}
              onClick={() => setOpen(true)}
              className="absolute inset-0 flex items-center gap-2.5 rounded-lg border border-border bg-background/60 px-3 text-left hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              style={{ borderRadius: 8 }}
            >
              {current.icon}
              <motion.span layout="position" className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px] font-medium">{current.label}</span>
              </motion.span>
              {current.hint && (
                <span className="hidden font-mono text-[10px] text-muted-foreground tabular-nums sm:inline">{current.hint}</span>
              )}
              <ChevronsUpDown className="size-3.5 text-muted-foreground" />
            </motion.button>
          ) : (
            <motion.div
              key="menu"
              layoutId="morph-shell"
              transition={SPRING}
              role="listbox"
              aria-label={ariaLabel}
              className="absolute inset-x-0 top-0 z-50 overflow-hidden border border-border bg-popover p-1 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.55)]"
              style={{ borderRadius: 12 }}
            >
              {options.map((o, i) => (
                <motion.button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={o.value === value}
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...SPRING, delay: 0.03 * i }}
                  onClick={() => {
                    onChange(o.value);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
                    o.value === value && "text-foreground",
                  )}
                >
                  {o.icon}
                  <span className="flex-1 truncate">{o.label}</span>
                  {o.hint && <span className="font-mono text-[10px] text-muted-foreground tabular-nums">{o.hint}</span>}
                  <Check className={cn("size-3.5 text-accent-gold", o.value !== value && "invisible")} />
                </motion.button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </LayoutGroup>
  );
}
