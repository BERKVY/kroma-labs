"use client";
// #6 Icon Swap — morphing / rotating icon transitions.
import { AnimatePresence, motion } from "framer-motion";
import type { ReactNode } from "react";
import { SPRING } from "./spring";

export function IconSwap({ state, children }: { state: string | boolean; children: ReactNode }) {
  return (
    <span className="relative inline-grid size-4 place-items-center">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={String(state)}
          initial={{ rotate: -90, scale: 0.4, opacity: 0, filter: "blur(2px)" }}
          animate={{ rotate: 0, scale: 1, opacity: 1, filter: "blur(0px)" }}
          exit={{ rotate: 90, scale: 0.4, opacity: 0, filter: "blur(2px)" }}
          transition={SPRING}
          className="col-start-1 row-start-1 grid place-items-center"
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
