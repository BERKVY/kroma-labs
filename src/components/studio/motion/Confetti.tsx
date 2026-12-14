"use client";
// #4 Confetti Burst — monochrome + gold micro-particles on batch completion.
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useState } from "react";

const COLORS = ["#F59E0B", "#FBBF24", "#E4E4E7", "#A1A1AA", "#FAFAFA", "#D97706"];

export function Confetti({ pulse }: { pulse: number }) {
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (!pulse) return;
    setActive(pulse);
    const t = setTimeout(() => setActive(0), 1800);
    return () => clearTimeout(t);
  }, [pulse]);

  const particles = useMemo(
    () =>
      Array.from({ length: 64 }, (_, i) => {
        const a = (i / 64) * Math.PI * 2 + Math.random() * 0.4;
        const v = 140 + Math.random() * 260;
        return {
          id: i,
          x: Math.cos(a) * v,
          y: Math.sin(a) * v - 120,
          r: Math.random() * 540 - 270,
          s: 3 + Math.random() * 5,
          c: COLORS[i % COLORS.length],
          round: Math.random() > 0.6,
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active],
  );

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[90] flex items-center justify-center">
      <AnimatePresence>
        {active > 0 &&
          particles.map((p) => (
            <motion.span
              key={`${active}-${p.id}`}
              initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 0.6 }}
              animate={{ x: p.x, y: [0, p.y, p.y + 320], opacity: [1, 1, 0], rotate: p.r, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1.6, ease: [0.22, 1, 0.36, 1], times: [0, 0.45, 1] }}
              style={{
                width: p.s,
                height: p.round ? p.s : p.s * 0.45,
                background: p.c,
                borderRadius: p.round ? 999 : 1,
                position: "absolute",
              }}
            />
          ))}
      </AnimatePresence>
    </div>
  );
}
