"use client";
// #15 Organic Shimmer — non-linear ambient sheen across the primary CTA.
import { motion, type HTMLMotionProps } from "framer-motion";
import { cn } from "@/lib/utils";
import { SPRING } from "./spring";

export function ShimmerButton({ className, children, disabled, ...props }: HTMLMotionProps<"button">) {
  return (
    <motion.button
      type="button"
      whileHover={disabled ? undefined : { scale: 1.012 }}
      whileTap={disabled ? undefined : { scale: 0.975 }}
      transition={SPRING}
      disabled={disabled}
      className={cn(
        "relative isolate inline-flex h-11 items-center justify-center gap-2 overflow-hidden rounded-lg bg-accent-gold px-5 text-sm font-semibold text-accent-gold-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_30px_-12px_rgba(245,158,11,0.65)] transition-[filter,opacity] focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      {...props}
    >
      <motion.span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 -left-1/2 z-0 w-1/2 skew-x-[-18deg]"
        style={{
          background:
            "linear-gradient(90deg, transparent, rgba(255,255,255,0.08) 30%, rgba(255,255,255,0.55) 50%, rgba(255,255,255,0.08) 70%, transparent)",
        }}
        animate={{ x: ["0%", "60%", "140%", "320%", "320%"], opacity: [0, 0.9, 1, 0.4, 0] }}
        transition={{
          duration: 3.6,
          times: [0, 0.18, 0.34, 0.62, 1],
          ease: [0.45, 0.05, 0.25, 1],
          repeat: Infinity,
          repeatDelay: 1.1,
        }}
      />
      <span className="relative z-10 inline-flex items-center gap-2">{children as React.ReactNode}</span>
    </motion.button>
  );
}
