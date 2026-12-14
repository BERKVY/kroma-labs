"use client";
// #17 Toast Open/Close — spring-physics floating pills on top of sonner.
import { motion } from "framer-motion";
import { toast } from "sonner";
import { Check, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "success" | "error" | "info";

function Pill({ id, message, tone }: { id: string | number; message: string; tone: Tone }) {
  const Icon = tone === "success" ? Check : tone === "error" ? X : Info;
  return (
    <motion.div
      layout
      initial={{ y: 24, scale: 0.9, opacity: 0, filter: "blur(4px)" }}
      animate={{ y: 0, scale: 1, opacity: 1, filter: "blur(0px)" }}
      transition={{ type: "spring", stiffness: 420, damping: 32 }}
      whileHover={{ scale: 1.02 }}
      onClick={() => toast.dismiss(id)}
      role="status"
      className={cn(
        "pointer-events-auto flex max-w-[min(92vw,420px)] cursor-default items-center gap-2.5 rounded-full border bg-popover/95 py-2 pr-4 pl-2 text-[13px] text-popover-foreground shadow-[0_12px_40px_-12px_rgba(0,0,0,0.45)] backdrop-blur-xl",
        tone === "error" && "border-destructive/50",
      )}
    >
      <span
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-full",
          tone === "success" && "bg-accent-gold text-accent-gold-foreground",
          tone === "error" && "bg-destructive/15 text-destructive",
          tone === "info" && "bg-muted text-foreground",
        )}
      >
        <Icon className="size-3.5" strokeWidth={2.5} />
      </span>
      <span className="truncate">{message}</span>
    </motion.div>
  );
}

const show = (tone: Tone) => (message: string) =>
  toast.custom((id) => <Pill id={id} message={message} tone={tone} />, {
    duration: tone === "error" ? 4200 : 2600,
  });

export const notify = {
  success: show("success"),
  error: show("error"),
  info: show("info"),
};
