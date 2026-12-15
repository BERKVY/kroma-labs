"use client";

import { FlaskConical, MonitorSmartphone, Moon, Send, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { activeItem, store, useStudio } from "./store";
import { IconSwap } from "./motion/IconSwap";
import { ShimmerText } from "./motion/ShimmerText";
import { APP_VERSION } from "./ChangelogModal";
import { videoPlanFor } from "./actions";
import { useMtCore } from "./ExportAdvisor";

export function useThemeSwitch() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const dark = !mounted || resolvedTheme !== "light";
  const toggle = () => {
    const root = document.documentElement;
    root.classList.add("theme-transition");
    setTheme(dark ? "light" : "dark");
    window.setTimeout(() => root.classList.remove("theme-transition"), 480);
  };
  return { dark, toggle };
}

export function TopBar() {
  const item = useStudio(activeItem);
  const bridgeLive = useStudio((s) => s.bridge.status === "online" && (!!s.bridge.device || Object.keys(s.bridge.incoming).length > 0));
  const watching = useStudio((s) => s.watch.active);
  const { dark, toggle } = useThemeSwitch();
  const delivery = useStudio((s) => s.delivery);
  const mt = useMtCore();
  const hdrOut = item?.kind === "video" && videoPlanFor(delivery, item, mt).output === "hlg";

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-hairline bg-panel px-3 md:px-4">
      <div className="flex items-baseline gap-2 select-none">
        <span className="font-mono text-[13px] font-semibold tracking-[0.18em]">KROMA</span>
        <span className="font-mono text-[13px] tracking-[0.18em] text-accent-gold">{"//"}</span>
        <span className="font-mono text-[13px] tracking-[0.18em] text-muted-foreground">LABS</span>
      </div>
      <button
        type="button"
        onClick={() => store.set({ changelogOpen: true })}
        className="rounded-full border border-border px-1.5 py-px font-mono text-[10px] text-muted-foreground tabular-nums transition-colors hover:border-accent-gold/50 hover:text-foreground"
        aria-label={`Version ${APP_VERSION} — what's new`}
        title="What's new"
      >
        v{APP_VERSION}
      </button>
      <span className="hidden h-4 w-px bg-hairline md:block" />
      <span className="hidden max-w-[28ch] truncate text-[12px] text-muted-foreground md:block">
        {item ? item.name : "No frame loaded"}
      </span>

      <div className="ml-auto flex items-center gap-1.5">
        <span className="hidden items-center gap-1.5 rounded-full border border-border px-2.5 py-1 sm:flex">
          <span className="relative flex size-1.5">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent-gold opacity-50" />
            <span className="relative inline-flex size-1.5 rounded-full bg-accent-gold" />
          </span>
          <ShimmerText className="font-mono text-[10px] font-medium tracking-[0.14em]">{hdrOut ? "PRO ENGINE // HDR HLG OUT" : "PRO ENGINE // sRGB LOCKED"}</ShimmerText>
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="relative" aria-label="Device & Media Hub" onClick={() => store.set({ hubOpen: true })}>
              <MonitorSmartphone />
              {(bridgeLive || watching) && (
                <span className="absolute top-1 right-1 size-1.5 rounded-full bg-emerald-500 ring-2 ring-panel" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>Device &amp; Media Hub — iPhone Wi-Fi, USB-C, paste</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="KROMA Labs (BETA / WIP)" onClick={() => store.set({ labsOpen: true })}>
              <FlaskConical />
            </Button>
          </TooltipTrigger>
          <TooltipContent>🧪 KROMA Labs — BETA / WIP tools</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="IG Web Pro Delivery" onClick={() => store.set({ igModalOpen: true })}>
              <Send />
            </Button>
          </TooltipTrigger>
          <TooltipContent>IG Web Pro Delivery</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={dark ? "Switch to Alabaster Gallery (light)" : "Switch to Obsidian Darkroom (dark)"} onClick={toggle}>
              <IconSwap state={dark}>{dark ? <Moon /> : <Sun />}</IconSwap>
            </Button>
          </TooltipTrigger>
          <TooltipContent>{dark ? "Obsidian Darkroom" : "Alabaster Gallery"}</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}
