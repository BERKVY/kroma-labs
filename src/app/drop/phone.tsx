"use client";

/** Pieces shared by the two phone pages (/drop and /get). Dark only, iPhone first. */
import { useEffect } from "react";
import { AlertTriangle, Loader2, RotateCcw, Wifi, WifiOff } from "lucide-react";

export const SPRING = { type: "spring", stiffness: 420, damping: 32 } as const;

export function fmt(n: number) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export type Link = "checking" | "online" | "expired" | "offline" | "missing";

export function PhoneShell({ title, badge, children }: { title: string; badge: React.ReactNode; children: React.ReactNode }) {
  return (
    <div
      className="min-h-dvh bg-[#09090B] text-[#E4E4E7] antialiased"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="mx-auto flex max-w-md flex-col gap-5 px-5 py-6">
        <header className="flex items-center justify-between">
          <div className="flex items-baseline gap-2 font-mono text-[13px] tracking-[0.18em] select-none">
            <span className="font-semibold">KROMA</span>
            <span className="text-[#F59E0B]">{"//"}</span>
            <span className="text-zinc-500">{title}</span>
          </div>
          {badge}
        </header>
        {children}
      </div>
    </div>
  );
}

export function LinkBadge({ link, detail, onRetry }: { link: Link; detail?: string; onRetry: () => void }) {
  const online = link === "online";
  return (
    <button
      type="button"
      onClick={onRetry}
      className="flex items-center gap-1.5 rounded-full border border-white/[0.1] px-2.5 py-1 font-mono text-[10px] tracking-widest"
    >
      {link === "checking" ? (
        <Loader2 className="size-3 animate-spin text-zinc-400" />
      ) : online ? (
        <Wifi className="size-3 text-emerald-400" />
      ) : (
        <WifiOff className="size-3 text-red-400" />
      )}
      <span className={online ? "text-emerald-400" : "text-zinc-400"}>
        {link === "checking" ? "PAIRING" : online ? `LINKED${detail ? ` · ${detail}` : ""}` : link === "expired" ? "EXPIRED" : "OFFLINE"}
      </span>
    </button>
  );
}

export function Notice({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex gap-2 rounded-xl border border-red-500/25 bg-red-500/[0.06] px-3.5 py-3 text-[13px] leading-snug text-zinc-300">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-400" />
      <div className="flex flex-col items-start gap-2">
        <p>{children}</p>
        {onRetry && (
          <button type="button" onClick={onRetry} className="flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 text-[13px] font-medium">
            <RotateCcw className="size-3.5" /> Try again
          </button>
        )}
      </div>
    </div>
  );
}

/** A locked phone suspends WebRTC. Needs HTTPS; silently does nothing on LAN pages. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let off = false;
    const take = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock
        .request("screen")
        .then((l) => {
          if (off) l.release();
          else lock = l;
        })
        .catch(() => {}); // low-power mode refuses; the footer still says to keep the screen on
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => {
      off = true;
      document.removeEventListener("visibilitychange", take);
      lock?.release().catch(() => {});
    };
  }, [active]);
}
