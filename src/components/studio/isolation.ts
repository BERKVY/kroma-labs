"use client";

/**
 * Static build only: install /coi-sw.js, then reload once so the page is
 * served with COOP/COEP and SharedArrayBuffer unlocks. The reload is skipped
 * if it wouldn't be safe (frames already imported) or didn't help last time.
 */
import { IS_STATIC, asset } from "@/lib/runtime";
import { store } from "./store";

const TRIED = "kroma.coi.reloaded";

export async function ensureIsolation() {
  if (!IS_STATIC || typeof window === "undefined") return;
  if (window.crossOriginIsolated) return sessionStorage.removeItem(TRIED);
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register(asset("/coi-sw.js"));
    await navigator.serviceWorker.ready;
    const s = store.get();
    if (sessionStorage.getItem(TRIED) || (s.items.length && !s.restored)) return; // restored frames come back by themselves
    sessionStorage.setItem(TRIED, "1");
    window.location.reload();
  } catch {
    /* blocked (private mode, enterprise policy): single-threaded H.264 still works */
  }
}
