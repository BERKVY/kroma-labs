"use client";
// #3 Text State Swap — vertical clip-path swap for action labels.
import { AnimatePresence, motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { SPRING } from "./spring";

export function TextSwap({ text, className }: { text: string; className?: string }) {
  return (
    <span className={cn("relative inline-grid overflow-hidden", className)}>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={text}
          initial={{ y: "100%", clipPath: "inset(100% 0 0 0)", opacity: 0 }}
          animate={{ y: "0%", clipPath: "inset(0% 0 0 0)", opacity: 1 }}
          exit={{ y: "-100%", clipPath: "inset(0 0 100% 0)", opacity: 0 }}
          transition={SPRING}
          className="col-start-1 row-start-1 whitespace-nowrap"
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
