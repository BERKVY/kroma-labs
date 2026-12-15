"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, FolderOpen, ImagePlus, Loader2, RotateCcw, X } from "lucide-react";
import { Outgoing } from "@/lib/p2p/channel";
import { P2PClient, type ClientSnapshot } from "@/lib/p2p/client";
import { P2PError, parseLink, sanitizeName } from "@/lib/p2p/protocol";
import { IS_STATIC } from "@/lib/runtime";
import { LinkBadge, Notice, PhoneShell, SPRING, fmt, useWakeLock, type Link } from "./phone";

const CHUNK = 4 * 1024 * 1024;
const TOKEN_KEY = "kroma.drop.token";

type Status = "queued" | "sending" | "done" | "error";
interface Job {
  id: string;
  file: File;
  sent: number;
  status: Status;
  error?: string;
}

/** `?token=` (or a stored one) = LAN bridge, `#p=` = WebRTC straight to the studio tab. */
type Mode = "lan" | "p2p";

/** crypto.randomUUID needs a secure context; plain-HTTP LAN pages don't have one. */
function rid() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function kindOf(f: File) {
  const n = f.name.toLowerCase();
  if (n.endsWith(".dng")) return "ProRAW";
  if (/\.(heic|heif)$/.test(n)) return "HEIC";
  if (/\.(mov|mp4|m4v)$/.test(n) || f.type.startsWith("video/")) return "Video";
  return n.split(".").pop()?.toUpperCase() ?? "File";
}

class HttpError extends Error {
  constructor(
    message: string,
    public status: number,
    public expected?: number,
  ) {
    super(message);
  }
}

function sendChunk(token: string, job: Job, index: number, count: number, onProgress: (loaded: number) => void) {
  const start = index * CHUNK;
  const blob = job.file.slice(start, Math.min(job.file.size, start + CHUNK));
  return new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", "/api/bridge/upload");
    x.setRequestHeader("content-type", "application/octet-stream");
    x.setRequestHeader("x-kroma-token", token);
    x.setRequestHeader("x-kroma-id", job.id);
    x.setRequestHeader("x-kroma-name", encodeURIComponent(job.file.name));
    x.setRequestHeader("x-kroma-mime", job.file.type || "application/octet-stream");
    x.setRequestHeader("x-kroma-size", String(job.file.size));
    x.setRequestHeader("x-kroma-index", String(index));
    x.setRequestHeader("x-kroma-count", String(count));
    x.upload.onprogress = (e) => onProgress(e.loaded);
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve();
      let msg = `HTTP ${x.status}`;
      let expected: number | undefined;
      try {
        const j = JSON.parse(x.responseText);
        msg = j.error ?? msg;
        expected = typeof j.expected === "number" ? j.expected : undefined;
      } catch {
        /* non-JSON */
      }
      reject(new HttpError(msg, x.status, expected));
    };
    x.onerror = () => reject(new HttpError("Wi-Fi connection dropped", 0));
    x.ontimeout = () => reject(new HttpError("Timed out", 0));
    x.timeout = 120_000;
    x.send(blob);
  });
}

export function DropClient() {
  const [token, setToken] = useState<string | null>(null);
  const [link, setLink] = useState<Link>("checking");
  const [mode, setMode] = useState<Mode>("lan");
  const [p2p, setP2P] = useState<ClientSnapshot | null>(null);
  const client = useRef<P2PClient | null>(null);
  const aborts = useRef(new Map<string, AbortController>());
  /** Kept per job so "Retry" resumes instead of starting over. */
  const outs = useRef(new Map<string, Outgoing>());
  const [jobs, setJobs] = useState<Job[]>([]);
  const [rate, setRate] = useState(0);
  const running = useRef(false);
  const jobsRef = useRef<Job[]>([]);
  const photos = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  jobsRef.current = jobs;

  // P2P link: pair with the studio tab directly.
  useEffect(() => {
    const onHash = () => window.location.reload(); // a new QR opened in this same tab
    window.addEventListener("hashchange", onHash);
    const target = parseLink(window.location.hash);
    if (!target) return () => window.removeEventListener("hashchange", onHash);
    const c = new P2PClient(target.peerId, target.key);
    client.current = c;
    setMode("p2p");
    const sync = () => {
      const s = c.get();
      setP2P(s);
      setLink(s.state === "online" ? "online" : s.state === "connecting" ? "checking" : s.error?.code === "denied" ? "expired" : "offline");
      // An idle link that drops is re-dialled once; a running transfer reconnects by itself.
      if (s.state === "lost" && !running.current) setTimeout(() => c.connect().catch(() => {}), 800);
    };
    const stop = c.subscribe(sync);
    const wake = () => {
      if (document.visibilityState === "visible" && c.get().state !== "online" && c.get().error?.code !== "denied") c.connect().catch(() => {});
    };
    const bye = () => c.close();
    const thaw = (e: PageTransitionEvent) => e.persisted && window.location.reload(); // back/forward cache: link is gone
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pagehide", bye);
    window.addEventListener("pageshow", thaw);
    c.connect().catch(() => {});
    return () => {
      stop();
      c.close();
      client.current = null;
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("pagehide", bye);
      window.removeEventListener("pageshow", thaw);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);

  // Token: URL first (fresh QR scan), then the last one used (home-screen launch).
  useEffect(() => {
    if (parseLink(window.location.hash)) return;
    if (IS_STATIC) return setLink("missing"); // no server behind this page
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get("token");
    const t = fromUrl && /^[a-f0-9]{32}$/.test(fromUrl) ? fromUrl : localStorage.getItem(TOKEN_KEY);
    if (fromUrl) localStorage.setItem(TOKEN_KEY, fromUrl);
    setToken(t);
    if (!t) setLink("missing");
    // "Add to Home Screen" reopens straight into the bridge.
    const manifest = document.createElement("link");
    manifest.rel = "manifest";
    manifest.href = `/api/bridge/manifest${t ? `?token=${t}` : ""}`;
    document.head.appendChild(manifest);
    return () => manifest.remove();
  }, []);

  const ping = useCallback(async () => {
    if (client.current) {
      if (client.current.get().state !== "online") client.current.connect().catch(() => {});
      return;
    }
    if (!token) return;
    setLink("checking");
    try {
      const r = await fetch(`/api/bridge/ping?token=${token}`, { method: "POST", cache: "no-store" });
      setLink(r.ok ? "online" : r.status === 401 ? "expired" : "offline");
    } catch {
      setLink("offline");
    }
  }, [token]);

  useEffect(() => {
    ping();
  }, [ping]);

  const patch = (id: string, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j)));

  const pump = useCallback(async () => {
    const peer = client.current;
    if (running.current || (!token && !peer)) return;
    running.current = true;
    let windowStart = performance.now();
    let windowBytes = 0;
    try {
      for (;;) {
        const job = jobsRef.current.find((j) => j.status === "queued");
        if (!job) break;
        if (peer) {
          await pumpP2P(peer, job);
          continue;
        }
        if (!token) break;
        patch(job.id, { status: "sending", sent: 0, error: undefined });
        const count = Math.max(1, Math.ceil(job.file.size / CHUNK));
        let index = 0;
        let retries = 0;
        try {
          while (index < count) {
            const base = index * CHUNK;
            try {
              await sendChunk(token, job, index, count, (loaded) => patch(job.id, { sent: base + loaded }));
              const size = Math.min(CHUNK, job.file.size - base);
              windowBytes += size;
              const dt = (performance.now() - windowStart) / 1000;
              if (dt > 0.8) {
                setRate(windowBytes / dt);
                windowStart = performance.now();
                windowBytes = 0;
              }
              index++;
              retries = 0;
            } catch (err) {
              const e = err as HttpError;
              if (e.status === 401) {
                setLink("expired");
                throw e;
              }
              if (e.status === 409 && typeof e.expected === "number") {
                index = e.expected; // resume where the desktop says we are
              } else if (++retries > 4) {
                throw e;
              } else {
                await new Promise((r) => setTimeout(r, 600 * retries));
              }
            }
          }
          patch(job.id, { status: "done", sent: job.file.size });
        } catch (err) {
          patch(job.id, { status: "error", error: err instanceof Error ? err.message : "Failed" });
          if ((err as HttpError).status === 401) break;
        }
      }
    } finally {
      running.current = false;
      setRate(0);
    }

    async function pumpP2P(c: P2PClient, job: Job) {
      patch(job.id, { status: "sending", error: undefined });
      const abort = new AbortController();
      aborts.current.set(job.id, abort);
      const f = job.file;
      const out = outs.current.get(job.id) ?? new Outgoing({ id: job.id, name: sanitizeName(f.name), mime: f.type, size: f.size }, f);
      outs.current.set(job.id, out);
      let last = -1;
      try {
        await c.sendFile(
          out,
          (acked) => {
            if (last >= 0) windowBytes += Math.max(0, acked - last);
            last = acked;
            const dt = (performance.now() - windowStart) / 1000;
            if (dt > 0.8) {
              setRate(windowBytes / dt);
              windowStart = performance.now();
              windowBytes = 0;
            }
            patch(job.id, { sent: acked });
          },
          abort.signal,
        );
        outs.current.delete(job.id);
        patch(job.id, { status: "done", sent: f.size });
      } catch (err) {
        const e = err instanceof P2PError ? err : new P2PError("protocol");
        if (e.code === "cancelled") {
          outs.current.delete(job.id);
          jobsRef.current = jobsRef.current.filter((j) => j.id !== job.id);
          setJobs((js) => js.filter((j) => j.id !== job.id));
        } else {
          // Off the queue before the next pass of this loop, which runs before React re-renders.
          jobsRef.current = jobsRef.current.map((j) => (j.id === job.id ? { ...j, status: "error" } : j));
          patch(job.id, { status: "error", error: e.message });
        }
      } finally {
        aborts.current.delete(job.id);
      }
    }
  }, [token]);

  useEffect(() => {
    if (link === "online" && jobs.some((j) => j.status === "queued")) pump();
  }, [jobs, link, pump]);

  const add = (list: FileList | null) => {
    if (!list?.length) return;
    const next = Array.from(list).map<Job>((file) => ({ id: rid(), file, sent: 0, status: "queued" }));
    setJobs((js) => [...next, ...js]);
  };

  const totals = useMemo(() => {
    const total = jobs.reduce((a, j) => a + j.file.size, 0);
    const sent = jobs.reduce((a, j) => a + j.sent, 0);
    return { total, sent, done: jobs.filter((j) => j.status === "done").length };
  }, [jobs]);

  const sending = jobs.some((j) => j.status === "sending");
  useWakeLock(sending);
  const isP2P = mode === "p2p";
  const route = p2p?.route === "relay" ? "RELAYED" : p2p?.route === "direct" ? "DIRECT" : undefined;

  return (
    <PhoneShell title="DROP" badge={<LinkBadge link={link} detail={isP2P ? route : undefined} onRetry={ping} />}>
      <section className="rounded-2xl border border-white/[0.08] bg-[#111114] p-5">
        <h1 className="text-xl font-semibold tracking-tight">Send originals to your desktop</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
          {isP2P
            ? "Encrypted, straight to the open studio tab — no cloud copy, no re-encoding. ProRAW DNG, HEIC and 4K video arrive byte-for-byte."
            : "Straight over your Wi-Fi — no cloud, no re-encoding. ProRAW DNG, HEIC and 4K video arrive byte-for-byte."}
        </p>

        <div className="mt-5 grid gap-2.5">
          <motion.button
            whileTap={{ scale: 0.97 }}
            transition={SPRING}
            type="button"
            disabled={link !== "online"}
            onClick={() => photos.current?.click()}
            className="flex h-14 items-center justify-center gap-2.5 rounded-xl bg-[#F59E0B] font-semibold text-black shadow-[0_8px_30px_-8px_rgba(245,158,11,0.6)] disabled:opacity-40"
          >
            <ImagePlus className="size-5" /> Choose photos &amp; videos
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.97 }}
            transition={SPRING}
            type="button"
            disabled={link !== "online"}
            onClick={() => files.current?.click()}
            className="flex h-12 items-center justify-center gap-2 rounded-xl border border-white/[0.12] text-sm font-medium disabled:opacity-40"
          >
            <FolderOpen className="size-4" /> From Files app
          </motion.button>
        </div>

        <p className="mt-4 rounded-lg border border-[#F59E0B]/25 bg-[#F59E0B]/[0.06] px-3 py-2.5 text-[12.5px] leading-snug text-zinc-300">
          <span className="font-semibold text-[#F59E0B]">iPhone tip · </span>
          Tap &apos;Options&apos; at top of Photo Picker <span className="whitespace-nowrap">-&gt;</span> Toggle &apos;All Photos Data&apos; ON to send untouched ProRAW &amp;
          original 4K.
        </p>

        <input
          ref={photos}
          type="file"
          multiple
          hidden
          accept="image/*,video/*,.dng,.DNG,.heic,.HEIC,.heif,.mov,.MOV,.mp4"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={files}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
      </section>

      {link === "expired" && (
        <Notice>This session ended. Open Device Hub on your desktop and scan the new QR code.</Notice>
      )}
      {link === "missing" && <Notice>Scan the QR code in KROMA // LABS → Device Hub to pair this phone.</Notice>}
      {link === "offline" && !isP2P && (
        <Notice>Can&apos;t reach the desktop. Make sure both devices are on the same Wi-Fi and KROMA is running.</Notice>
      )}
      {link === "offline" && isP2P && <Notice onRetry={ping}>{p2p?.error?.message ?? "Connection lost."}</Notice>}

      {jobs.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between font-mono text-[11px] tracking-wider text-zinc-500 tabular-nums">
            <span>
              {totals.done}/{jobs.length} SENT · {fmt(totals.sent)} / {fmt(totals.total)}
            </span>
            <span>{rate > 0 ? `${(rate / 1024 ** 2).toFixed(1)} MB/s` : ""}</span>
          </div>
          <ul className="flex flex-col gap-2">
            <AnimatePresence initial={false}>
              {jobs.map((j) => (
                <motion.li
                  key={j.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={SPRING}
                  className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#111114] px-3.5 py-3"
                >
                  <div className="flex items-center gap-3">
                    <span className="rounded border border-white/[0.12] px-1.5 py-0.5 font-mono text-[9px] tracking-widest text-zinc-400">
                      {kindOf(j.file)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm">{j.file.name}</span>
                    <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{fmt(j.file.size)}</span>
                    <StatusIcon
                      job={j}
                      onRetry={() => {
                        patch(j.id, isP2P ? { status: "queued" } : { status: "queued", sent: 0 });
                        if (isP2P) ping();
                      }}
                      onRemove={() => setJobs((js) => js.filter((x) => x.id !== j.id))}
                      onCancel={isP2P ? () => aborts.current.get(j.id)?.abort() : undefined}
                    />
                  </div>
                  <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/[0.06]">
                    <motion.div
                      className={j.status === "error" ? "h-full bg-red-500" : "h-full bg-[#F59E0B]"}
                      initial={false}
                      animate={{ width: `${(j.sent / Math.max(1, j.file.size)) * 100}%` }}
                      transition={{ type: "tween", duration: 0.25 }}
                    />
                  </div>
                  {j.error && <p className="mt-1.5 text-[11px] text-red-400">{j.error}</p>}
                  {isP2P && j.status === "done" && <p className="mt-1.5 font-mono text-[10px] tracking-wider text-emerald-400">SHA-256 VERIFIED ON THE DESKTOP</p>}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </section>
      )}

      <footer className="pt-2 text-center font-mono text-[10px] leading-relaxed tracking-wider text-zinc-600">
        KEEP THIS SCREEN OPEN WHILE SENDING
        <br />
        {isP2P ? "KEEP THE STUDIO TAB OPEN ON THE COMPUTER" : "SAFARI → SHARE → ADD TO HOME SCREEN FOR ONE-TAP ACCESS"}
      </footer>
    </PhoneShell>
  );
}

function StatusIcon({ job, onRetry, onRemove, onCancel }: { job: Job; onRetry: () => void; onRemove: () => void; onCancel?: () => void }) {
  if (job.status === "done")
    return (
      <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={SPRING} className="grid size-5 place-items-center rounded-full bg-emerald-500 text-black">
        <Check className="size-3" strokeWidth={3} />
      </motion.span>
    );
  if (job.status === "sending")
    return (
      <span className="flex items-center gap-2.5">
        <Loader2 className="size-4 animate-spin text-[#F59E0B]" />
        {onCancel && (
          <button type="button" aria-label="Cancel" onClick={onCancel} className="text-zinc-500">
            <X className="size-4" />
          </button>
        )}
      </span>
    );
  if (job.status === "error")
    return (
      <button type="button" aria-label="Retry" onClick={onRetry} className="text-red-400">
        <RotateCcw className="size-4" />
      </button>
    );
  return (
    <button type="button" aria-label="Remove" onClick={onRemove} className="text-zinc-500">
      <X className="size-4" />
    </button>
  );
}
