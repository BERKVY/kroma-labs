"use client";

/**
 * Desktop side of the Wi-Fi bridge: listens on SSE, pulls each finished upload
 * byte-for-byte from the local server and drops it into the WebGL workspace.
 */
import { importFiles } from "./actions";
import { store, type BridgeState } from "./store";
import { notify } from "./motion/MotionToast";

export interface BridgeInfo {
  token: string;
  port: number;
  addresses: { name: string; address: string; preferred: boolean }[];
}

type Ev =
  | { type: "ready" }
  | { type: "hello"; device: string }
  | { type: "progress"; id: string; name: string; received: number; total: number }
  | { type: "file"; id: string; name: string; size: number; mime: string }
  | { type: "error"; id: string; name: string; message: string };

const setBridge = (patch: Partial<BridgeState> | ((b: BridgeState) => Partial<BridgeState>)) =>
  store.set((s) => ({ bridge: { ...s.bridge, ...(typeof patch === "function" ? patch(s.bridge) : patch) } }));

export async function fetchBridgeInfo(): Promise<BridgeInfo | { error: string }> {
  try {
    const r = await fetch("/api/bridge/info", { cache: "no-store" });
    const j = await r.json();
    return r.ok ? (j as BridgeInfo) : { error: j.error ?? `HTTP ${r.status}` };
  } catch {
    return { error: "Server unreachable" };
  }
}

export async function rotateBridgeToken(): Promise<string | null> {
  const r = await fetch("/api/bridge/info", { method: "POST" });
  return r.ok ? ((await r.json()).token as string) : null;
}

const handled = new Set<string>();
let queue: Promise<void> = Promise.resolve();

async function pull(id: string, name: string, mime: string) {
  if (handled.has(id)) return;
  handled.add(id);
  try {
    const r = await fetch(`/api/bridge/file/${id}`, { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const blob = await r.blob();
    const file = new File([blob], name, { type: mime || blob.type, lastModified: Date.now() });
    setBridge((b) => {
      const incoming = { ...b.incoming };
      delete incoming[id];
      return { incoming, received: b.received + 1 };
    });
    await importFiles([file], "wifi");
    await fetch(`/api/bridge/file/${id}`, { method: "DELETE" }).catch(() => 0);
  } catch (err) {
    handled.delete(id);
    notify.error(`Wi-Fi import failed — ${name}: ${err instanceof Error ? err.message : "error"}`);
  }
}

/** Start listening (idempotent). Returns a disposer. */
export function connectBridge(): () => void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return () => {};
  let es: EventSource | null = null;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let fails = 0;

  const open = async () => {
    // Probe first: plain `next dev` (no custom server) answers 503 — stay quiet.
    const probe = await fetch("/api/bridge/info", { cache: "no-store" }).catch(() => null);
    if (closed) return;
    if (!probe || probe.status === 503 || probe.status === 403 || probe.status === 404) {
      setBridge({ status: "unavailable" });
      return;
    }
    es = new EventSource("/api/bridge/events");
    es.onopen = () => {
      fails = 0;
      setBridge({ status: "online" });
    };
    es.onerror = () => {
      es?.close();
      setBridge({ status: "offline" });
      if (!closed) retry = setTimeout(open, Math.min(15000, 1000 * 2 ** fails++));
    };
    es.onmessage = (m) => {
      let e: Ev;
      try {
        e = JSON.parse(m.data);
      } catch {
        return;
      }
      if (e.type === "hello") {
        setBridge({ device: e.device });
        notify.info(`${e.device} paired over Wi-Fi`);
      } else if (e.type === "progress") {
        setBridge((b) => ({ incoming: { ...b.incoming, [e.id]: { name: e.name, received: e.received, total: e.total } } }));
      } else if (e.type === "file") {
        queue = queue.then(() => pull(e.id, e.name, e.mime));
      } else if (e.type === "error") {
        setBridge((b) => {
          const incoming = { ...b.incoming };
          delete incoming[e.id];
          return { incoming };
        });
        notify.error(`${e.name}: ${e.message}`);
      }
    };
  };
  open();
  return () => {
    closed = true;
    clearTimeout(retry);
    es?.close();
  };
}
