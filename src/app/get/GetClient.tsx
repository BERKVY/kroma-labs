"use client";

/**
 * Phone side of "Send to iPhone (QR)".
 *   #p=&k=&f=  WebRTC from the open studio tab. HTTPS page, so Web Share can hand the
 *              file to iOS ("Save Image" / "Save Video").
 *   ?s=        LAN bridge. Plain HTTP has no Web Share: long-press or download instead.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Check, Download, Loader2, Share } from "lucide-react";
import { P2PClient } from "@/lib/p2p/client";
import { HEX_ID, P2PError, parseLink } from "@/lib/p2p/protocol";
import { IS_STATIC } from "@/lib/runtime";
import { LinkBadge, Notice, PhoneShell, SPRING, fmt, useWakeLock, type Link } from "../drop/phone";

interface Meta {
  name: string;
  mime: string;
  size: number;
}
/** What the buttons act on. `file` is set when the bytes are already in this tab. */
interface Ready extends Meta {
  url: string;
  downloadUrl: string;
  file: File | null;
  verified: boolean;
}

const isVideo = (m: Meta) => m.mime.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(m.name);
const canShareFile = (f: File | null): f is File => {
  try {
    return !!f && window.isSecureContext && !!navigator.canShare?.({ files: [f] });
  } catch {
    return false;
  }
};

export function GetClient() {
  const [link, setLink] = useState<Link>("checking");
  const [route, setRoute] = useState<string | undefined>();
  const [mode, setMode] = useState<"lan" | "p2p">("lan");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [got, setGot] = useState(0);
  const [ready, setReady] = useState<Ready | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shared, setShared] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const client = useRef<P2PClient | null>(null);
  const [run, setRun] = useState(0);
  const retry = useCallback(() => setRun((n) => n + 1), []);
  const done = useRef(false);

  useEffect(() => {
    const onHash = () => window.location.reload(); // a new QR opened in this same tab
    const thaw = (e: PageTransitionEvent) => e.persisted && !done.current && window.location.reload(); // back/forward cache
    window.addEventListener("hashchange", onHash);
    window.addEventListener("pageshow", thaw);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("pageshow", thaw);
    };
  }, []);

  useEffect(() => {
    let off = false;
    let url: string | null = null;
    setError(null);
    setLink("checking");
    const fail = (e: unknown) => {
      if (off) return;
      const code = e instanceof P2PError ? e.code : null;
      setLink(code === "denied" || code === "gone" ? "expired" : "offline");
      setError(e instanceof Error ? e.message : "Something went wrong");
    };

    const target = parseLink(window.location.hash);
    if (target?.share) {
      setMode("p2p");
      const c = new P2PClient(target.peerId, target.key);
      client.current = c;
      const stop = c.subscribe(() => {
        const s = c.get();
        setRoute(s.route === "relay" ? "RELAYED" : s.route === "direct" ? "DIRECT" : undefined);
        if (s.state === "online") setLink("online");
        else if (!done.current && s.state === "connecting") setLink("checking");
      });
      const bye = () => c.close();
      window.addEventListener("pagehide", bye);
      c.fetchFile(target.share, (m, received) => {
        if (off) return;
        setMeta(m);
        setGot(received);
      })
        .then(({ file }) => {
          if (off) return;
          done.current = true;
          url = URL.createObjectURL(file);
          setGot(file.size);
          setReady({ name: file.name, mime: file.type, size: file.size, url, downloadUrl: url, file, verified: true });
        })
        .catch(fail);
      return () => {
        off = true;
        stop();
        window.removeEventListener("pagehide", bye);
        c.close();
        client.current = null;
        if (url) URL.revokeObjectURL(url);
      };
    }

    const id = new URLSearchParams(window.location.search).get("s") ?? "";
    if (IS_STATIC || !HEX_ID.test(id)) {
      setLink("missing");
      return;
    }
    (async () => {
      const base = `/api/bridge/share/${id}`;
      const r = await fetch(base, { cache: "no-store" }).catch(() => null);
      if (off) return;
      if (!r) return fail(new Error("Can't reach the computer. Join the same Wi-Fi and keep KROMA running."));
      if (!r.ok) return fail(new P2PError("gone"));
      const m = (await r.json()) as Meta;
      if (off) return;
      setMeta(m);
      setLink("online");
      const lan: Ready = { ...m, url: `${base}/file`, downloadUrl: `${base}/file?dl=1`, file: null, verified: false };
      // Web Share only exists in a secure context, and needs the bytes before the tap.
      if (window.isSecureContext && typeof navigator.canShare === "function") {
        const blob = await fetch(lan.url)
          .then((x) => (x.ok ? x.blob() : null))
          .catch(() => null);
        if (blob) lan.file = new File([blob], m.name, { type: m.mime });
      }
      if (off) return;
      done.current = true;
      setGot(m.size);
      setReady(lan);
    })();
    return () => {
      off = true;
    };
  }, [run]);

  useWakeLock(mode === "p2p" && !ready && !error);

  const save = async () => {
    if (!ready?.file) return;
    setShared("busy");
    try {
      await navigator.share({ files: [ready.file] });
      setShared("done");
    } catch (e) {
      // AbortError = the user closed the share sheet.
      setShared(e instanceof DOMException && e.name === "AbortError" ? "idle" : "failed");
    }
  };

  const video = meta ? isVideo(meta) : false;
  const shareable = canShareFile(ready?.file ?? null);

  return (
    <PhoneShell title="GET" badge={<LinkBadge link={link} detail={mode === "p2p" ? route : undefined} onRetry={() => !ready && retry()} />}>
      {link === "missing" && <Notice>Open KROMA // LABS on your computer, export something and choose “Send to iPhone (QR)”.</Notice>}
      {error && <Notice onRetry={retry}>{error}</Notice>}

      {!error && link !== "missing" && (
        <section className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111114]">
          <div className="relative grid min-h-52 place-items-center bg-black">
            {ready ? (
              video ? (
                <video src={ready.url} controls playsInline muted preload="metadata" className="max-h-[62dvh] w-full" />
              ) : (
                // No overlay on top: iOS long-press must hit the image itself.
                <img src={ready.url} alt={ready.name} className="max-h-[62dvh] w-full object-contain" />
              )
            ) : (
              <Progress got={got} size={meta?.size ?? 0} />
            )}
          </div>
          <div className="flex flex-col gap-1 px-4 py-3.5">
            <span className="truncate text-sm font-medium">{meta?.name ?? "Waiting for the studio…"}</span>
            <span className="flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-zinc-500 tabular-nums">
              {meta && fmt(meta.size)}
              {ready?.verified && (
                <span className="flex items-center gap-1 text-emerald-400">
                  <Check className="size-3" strokeWidth={3} /> SHA-256 VERIFIED
                </span>
              )}
            </span>
          </div>
        </section>
      )}

      {ready && shareable && (
        <div className="flex flex-col gap-2.5">
          <motion.button
            whileTap={{ scale: 0.97 }}
            transition={SPRING}
            type="button"
            onClick={save}
            disabled={shared === "busy"}
            className="flex h-14 items-center justify-center gap-2.5 rounded-xl bg-[#F59E0B] font-semibold text-black shadow-[0_8px_30px_-8px_rgba(245,158,11,0.6)] disabled:opacity-60"
          >
            {shared === "busy" ? <Loader2 className="size-5 animate-spin" /> : <Share className="size-5" />}
            Save to Photos
          </motion.button>
          <p role="status" className="text-center text-[13px] leading-snug text-zinc-400">
            {shared === "done"
              ? "Handed to iOS. Check the Photos app."
              : shared === "failed"
                ? "The share sheet didn't open. Use the download below."
                : `In the share sheet, choose “${video ? "Save Video" : "Save Image"}”.`}
          </p>
          <DownloadLink ready={ready} quiet />
        </div>
      )}

      {ready && !shareable && (
        <div className="flex flex-col gap-3">
          {video ? (
            <>
              <DownloadLink ready={ready} />
              <Steps items={["Tap Download", "Open it in Files → Downloads", "Share → Save Video"]} />
            </>
          ) : (
            <>
              <p className="rounded-xl border border-[#F59E0B]/25 bg-[#F59E0B]/[0.06] px-3.5 py-3 text-[14px] leading-snug">
                <span className="font-semibold text-[#F59E0B]">Touch and hold the picture</span> → Save to Photos
              </p>
              <DownloadLink ready={ready} quiet />
            </>
          )}
          {mode === "lan" && (
            <p className="text-[12px] leading-snug text-zinc-500">
              One-tap saving needs a secure (HTTPS) page. Pick “One-tap (P2P)” in the desktop dialog and scan the new code.
            </p>
          )}
        </div>
      )}

      {mode === "p2p" && !ready && !error && (
        <footer className="pt-2 text-center font-mono text-[10px] leading-relaxed tracking-wider text-zinc-600">
          KEEP THIS SCREEN AND THE STUDIO TAB OPEN
        </footer>
      )}
    </PhoneShell>
  );
}

function Progress({ got, size }: { got: number; size: number }) {
  const pct = size ? (got / size) * 100 : 0;
  return (
    <div className="flex w-full max-w-[240px] flex-col items-center gap-3 p-6 font-mono text-[11px] text-zinc-400 tabular-nums">
      <Loader2 className="size-6 animate-spin text-[#F59E0B]" />
      {size > 0 ? (
        <>
          <span>
            {fmt(got)} / {fmt(size)}
          </span>
          <span role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className="h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <span className="block h-full bg-[#F59E0B] transition-[width] duration-200" style={{ width: `${pct}%` }} />
          </span>
        </>
      ) : (
        <span>CONNECTING</span>
      )}
    </div>
  );
}

function DownloadLink({ ready, quiet }: { ready: Ready; quiet?: boolean }) {
  return (
    <a
      href={ready.downloadUrl}
      download={ready.name}
      className={
        quiet
          ? "flex h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.12] text-sm font-medium"
          : "flex h-14 items-center justify-center gap-2.5 rounded-xl bg-[#F59E0B] font-semibold text-black"
      }
    >
      <Download className={quiet ? "size-4" : "size-5"} /> Download {quiet ? "to Files" : ""}
    </a>
  );
}

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="flex flex-col gap-2 text-[14px]">
      {items.map((t, i) => (
        <li key={t} className="flex items-center gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full border border-white/[0.12] font-mono text-[11px] text-zinc-400">{i + 1}</span>
          {t}
        </li>
      ))}
    </ol>
  );
}
