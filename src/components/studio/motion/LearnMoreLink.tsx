"use client";
// #19 Learn More Hover — expanding hairline underline + arrow nudge.
import { motion } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { SPRING } from "./spring";

export function LearnMoreLink({
  children,
  onClick,
  className,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      initial="rest"
      whileHover="hover"
      whileFocus="hover"
      animate="rest"
      className={cn("group relative inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none", className)}
    >
      <span className="relative">
        {children}
        <motion.span
          aria-hidden
          className="absolute -bottom-0.5 left-0 h-px w-full origin-left bg-current"
          variants={{ rest: { scaleX: 0.18, opacity: 0.5 }, hover: { scaleX: 1, opacity: 1 } }}
          transition={SPRING}
        />
      </span>
      <motion.span variants={{ rest: { x: 0, y: 0 }, hover: { x: 2, y: -2 } }} transition={SPRING}>
        <ArrowUpRight className="size-3.5" />
      </motion.span>
    </motion.button>
  );
}
