"use client";
// #18 Like Button — tactile spring star toggle with a particle ring.
import { AnimatePresence, motion } from "framer-motion";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { SPRING } from "./spring";

export function LikeButton({
  active,
  onToggle,
  className,
  label = "Favorite preset",
}: {
  active: boolean;
  onToggle: () => void;
  className?: string;
  label?: string;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      whileTap={{ scale: 0.78 }}
      transition={SPRING}
      className={cn(
        "relative grid size-7 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
        active && "text-accent-gold hover:text-accent-gold",
        className,
      )}
    >
      <motion.span
        key={String(active)}
        initial={{ scale: active ? 0.4 : 1, rotate: active ? -45 : 0 }}
        animate={{ scale: 1, rotate: 0 }}
        transition={{ type: "spring", stiffness: 520, damping: 14 }}
        className="grid place-items-center"
      >
        <Star className="size-3.5" fill={active ? "currentColor" : "none"} strokeWidth={2} />
      </motion.span>
      <AnimatePresence>
        {active &&
          Array.from({ length: 6 }, (_, i) => {
            const a = (i / 6) * Math.PI * 2;
            return (
              <motion.span
                key={i}
                aria-hidden
                className="absolute size-1 rounded-full bg-accent-gold"
                initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
                animate={{ x: Math.cos(a) * 13, y: Math.sin(a) * 13, opacity: 0, scale: 0.4 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.5, ease: "easeOut" }}
              />
            );
          })}
      </AnimatePresence>
    </motion.button>
  );
}
