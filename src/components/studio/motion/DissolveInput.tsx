"use client";
// #11 Input Clear with Dissolve — opacity + blur dissolve when clearing.
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { SPRING } from "./spring";

export function DissolveInput({
  value,
  onChange,
  placeholder,
  suffix,
  inputMode,
  className,
  ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  suffix?: string;
  inputMode?: "decimal" | "text";
  className?: string;
  ariaLabel: string;
}) {
  const [ghost, setGhost] = useState<string | null>(null);
  const clear = () => {
    setGhost(value);
    onChange("");
    setTimeout(() => setGhost(null), 420);
  };
  return (
    <div
      className={cn(
        "relative flex h-8 items-center rounded-md border border-border bg-background/60 pr-1 pl-2.5 transition-colors focus-within:border-ring",
        className,
      )}
    >
      <div className="relative flex-1">
        <input
          aria-label={ariaLabel}
          value={value}
          inputMode={inputMode}
          placeholder={ghost ? "" : placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="w-full bg-transparent font-mono text-[12px] tabular-nums outline-none placeholder:text-muted-foreground/70"
        />
        <AnimatePresence>
          {ghost && (
            <motion.span
              aria-hidden
              initial={{ opacity: 1, filter: "blur(0px)", y: 0, letterSpacing: "0em" }}
              animate={{ opacity: 0, filter: "blur(6px)", y: -3, letterSpacing: "0.12em" }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
              className="pointer-events-none absolute inset-y-0 left-0 flex items-center font-mono text-[12px] tabular-nums"
            >
              {ghost}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      {suffix && <span className="mr-1 font-mono text-[10px] tracking-wider text-muted-foreground">{suffix}</span>}
      <AnimatePresence>
        {value && (
          <motion.button
            type="button"
            aria-label={`Clear ${ariaLabel}`}
            onClick={clear}
            initial={{ scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.5, opacity: 0 }}
            transition={SPRING}
            className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3" />
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
