"use client";

/**
 * Desktop side of the phone link.
 *  - LAN bridge: listens on SSE, pulls each finished upload byte-for-byte from the
 *    local server and drops it into the WebGL workspace.
 *  - P2P: lazy singleton around the WebRTC host (src/lib/p2p). It contacts the PeerJS
 *    broker only once the hub or "Send to iPhone" actually switches to P2P.
 */
import { P2PHost } from "@/lib/p2p/host";
import { IS_STATIC, p2pBase } from "@/lib/runtime";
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
  if (IS_STATIC) return { error: "No local server in this build" };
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
  if (IS_STATIC) {
    setBridge({ status: "unavailable" });
    return () => {};
  }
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

// ------------------------------------------------------- LAN sharing --
/** Hand one export to the local server; the returned id is the phone's only credential. */
export async function shareOverLan(file: File): Promise<string> {
  const r = await fetch("/api/bridge/share", {
    method: "POST",
    headers: {
      "content-type": "application/octet-stream",
      "x-kroma-name": encodeURIComponent(file.name),
      "x-kroma-mime": file.type || "application/octet-stream",
    },
    body: file,
  });
  const j = (await r.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!r.ok || !j.id) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j.id;
}

export const unshareLan = (id: string) => fetch(`/api/bridge/share/${id}`, { method: "DELETE", keepalive: true }).catch(() => null);

// --------------------------------------------------------------- P2P --
/** Constructing it is free: no network until `start()`. */
export const p2pHost = new P2PHost((file) => {
  queue = queue.then(async () => {
    store.set((s) => ({ bridge: { ...s.bridge, received: s.bridge.received + 1 } }));
    await importFiles([file], "wifi");
  });
});

/** Closing the tab tells paired phones at once instead of after an ICE timeout. */
if (typeof window !== "undefined") window.addEventListener("pagehide", () => p2pHost.stop());

// Trailing slash: the static export serves /drop/index.html; the Node server redirects.
export const dropLink = (peerId: string, key: string) => `${p2pBase()}/drop/#p=${peerId}&k=${key}`;
export const getLink = (peerId: string, key: string, share: string) => `${p2pBase()}/get/#p=${peerId}&k=${key}&f=${share}`;

let pagesLive = IS_STATIC;

/**
 * A P2P QR opens the hosted phone page, so it must exist before we show one.
 * Pages answers with `access-control-allow-origin: *`, which also satisfies our COEP.
 */
export async function checkPhonePage(): Promise<"live" | "missing" | "offline"> {
  if (pagesLive) return "live";
  try {
    const r = await fetch(`${p2pBase()}/drop/`, { cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(8000) });
    pagesLive = r.ok;
    return r.ok ? "live" : "missing";
  } catch {
    // Pages' own 404 has no CORS header, so "not deployed" also ends up here.
    return navigator.onLine ? "missing" : "offline";
  }
}
