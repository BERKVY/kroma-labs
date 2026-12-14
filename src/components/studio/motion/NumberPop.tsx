"use client";
// #2 Number Pop-in — spring-animated numeric transitions with a tactile pop.
import { motion, useMotionValue, useSpring, useMotionValueEvent, AnimatePresence } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { SPRING } from "./spring";

export function NumberPop({
  value,
  format = (v) => v.toFixed(0),
  className,
  pop = true,
}: {
  value: number;
  format?: (v: number) => string;
  className?: string;
  pop?: boolean;
}) {
  const mv = useMotionValue(value);
  const spring = useSpring(mv, SPRING);
  const [text, setText] = useState(() => format(value));
  const fmt = useRef(format);
  fmt.current = format;
  useEffect(() => {
    mv.set(value);
  }, [value, mv]);
  useMotionValueEvent(spring, "change", (v) => setText(fmt.current(v)));
  useEffect(() => setText(fmt.current(spring.get())), [spring]);

  return (
    <span className={cn("relative inline-flex font-mono tabular-nums", className)}>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={pop ? Math.round(value * 100) : "static"}
          initial={pop ? { scale: 0.86, opacity: 0.4, y: 2 } : false}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          transition={SPRING}
          className="inline-block"
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
