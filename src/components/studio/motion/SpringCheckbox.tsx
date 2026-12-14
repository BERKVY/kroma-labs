"use client";
// #20 Checkbox Check — spring-drawn SVG checkbox.
import { motion } from "framer-motion";
import { useId } from "react";
import { cn } from "@/lib/utils";
import { SPRING } from "./spring";

export function SpringCheckbox({
  checked,
  onChange,
  label,
  hint,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: React.ReactNode;
  hint?: React.ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        "group flex cursor-pointer items-start gap-3 rounded-md py-1.5 select-none",
        disabled && "cursor-not-allowed opacity-60",
        className,
      )}
    >
      <button
        id={id}
        type="button"
        role="checkbox"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="relative mt-0.5 grid size-4 shrink-0 place-items-center rounded-[4px] border border-border bg-background transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none data-[state=on]:border-accent-gold data-[state=on]:bg-accent-gold"
        data-state={checked ? "on" : "off"}
      >
        <motion.svg viewBox="0 0 16 16" className="size-3 text-accent-gold-foreground" initial={false}>
          <motion.path
            d="M3.5 8.5l3 3 6-7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={false}
            animate={{ pathLength: checked ? 1 : 0, opacity: checked ? 1 : 0 }}
            transition={SPRING}
          />
        </motion.svg>
        <motion.span
          aria-hidden
          className="absolute inset-0 rounded-[4px]"
          initial={false}
          animate={{ scale: checked ? [1, 1.18, 1] : 1 }}
          transition={{ duration: 0.28 }}
        />
      </button>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[13px] leading-tight text-foreground">{label}</span>
        {hint && <span className="text-[11px] leading-snug text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}
