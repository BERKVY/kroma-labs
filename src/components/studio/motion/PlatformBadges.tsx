"use client";
// #8 Avatar Group Hover — overlapping platform badges that fan out on hover.
import { motion } from "framer-motion";
import { PLATFORMS, type PlatformId } from "@/engine/smartCompressor";
import { cn } from "@/lib/utils";
import { SPRING } from "./spring";

const GLYPH: Record<PlatformId, string> = {
  "ig-story": "ST",
  "ig-portrait": "4:5",
  "ig-square": "1:1",
  "ig-reels": "RL",
  tiktok: "TT",
  x: "X",
};

export function PlatformBadges({ active, onPick }: { active: PlatformId; onPick: (id: PlatformId) => void }) {
  const list = PLATFORMS;
  return (
    <motion.div
      initial="rest"
      whileHover="fan"
      animate="rest"
      className="flex items-center pr-9 [&>*+*]:-ml-2.5"
      role="group"
      aria-label="Quick platform"
    >
      {list.map((p, i) => (
        <motion.button
          key={p.id}
          type="button"
          title={p.label}
          aria-label={p.label}
          aria-pressed={active === p.id}
          onClick={() => onPick(p.id)}
          variants={{
            rest: { x: 0, rotate: 0, y: 0 },
            fan: { x: i * 9, rotate: (i - (list.length - 1) / 2) * 6, y: Math.abs(i - (list.length - 1) / 2) * 1.5 },
          }}
          whileHover={{ y: -4, scale: 1.08, zIndex: 10 }}
          transition={SPRING}
          style={{ zIndex: active === p.id ? list.length + 1 : list.length - i }}
          className={cn(
            "relative grid size-8 place-items-center rounded-full border-2 border-panel bg-muted font-mono text-[9px] font-semibold tracking-tight text-muted-foreground shadow-sm",
            active === p.id && "bg-accent-gold text-accent-gold-foreground",
          )}
        >
          {GLYPH[p.id]}
        </motion.button>
      ))}
    </motion.div>
  );
}
