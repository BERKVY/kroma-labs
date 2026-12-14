"use client";
// #13 Text Reveal — masked line-by-line reveal for telemetry & diagnostics.
import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function TextReveal({
  lines,
  className,
  revealKey,
}: {
  lines: ReactNode[];
  className?: string;
  revealKey?: string | number;
}) {
  return (
    <div key={revealKey} className={cn("flex flex-col", className)}>
      {lines.map((line, i) => (
        <span key={i} className="block overflow-hidden">
          <motion.span
            className="block"
            initial={{ y: "110%" }}
            animate={{ y: "0%" }}
            transition={{ type: "spring", stiffness: 420, damping: 32, delay: i * 0.045 }}
          >
            {line}
          </motion.span>
        </span>
      ))}
    </div>
  );
}
