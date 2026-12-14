"use client";
// #7 Success Check — SVG pathLength draw-on checkmark.
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";

export function SuccessCheck({ className, size = 18 }: { className?: string; size?: number }) {
  return (
    <motion.svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={cn("text-accent-gold", className)}
      initial={{ scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 420, damping: 32 }}
    >
      <motion.circle
        cx="12"
        cy="12"
        r="10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.45, ease: [0.65, 0, 0.35, 1] }}
      />
      <motion.path
        d="M7.5 12.5l3 3 6-7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.35, delay: 0.3, ease: [0.65, 0, 0.35, 1] }}
      />
    </motion.svg>
  );
}
