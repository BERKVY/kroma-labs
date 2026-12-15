"use client";

/**
 * "Send to iPhone (QR)": hands the last export to a phone without any upload site.
 *   Same Wi-Fi   the local server serves the file to whoever holds the one-off id.
 *   P2P          this tab streams it over WebRTC to the hosted page, which runs on
 *                HTTPS and can therefore open the iOS share sheet ("Save Image").
 * Closing the dialog revokes the link in both modes.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Copy, Wifi } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatBytes } from "@/engine/smartCompressor";
import { fetchBridgeInfo, getLink, p2pHost, shareOverLan, unshareLan, type BridgeInfo } from "./bridgeClient";
import { AddressPicker, LinkModeSwitch, P2PFootnote, P2PGate, QrPending, QrPlate, TransferBar, useP2PHost, usePhonePage, type LinkMode } from "./DeviceHub";
import { store, useStudio, type ExportResult } from "./store";
import { notify } from "./motion/MotionToast";
import { SPRING } from "./motion/spring";
import { SuccessCheck } from "./motion/SuccessCheck";

export function SendToPhone() {
  const current = useStudio((s) => s.sendToPhone);
  // Keep the content through the close animation.
  const last = useRef<ExportResult | null>(null);
  if (current) last.current = current;
  const r = current ?? last.current;
  const sending = useP2PHost().transfers.some((t) => t.dir === "out" && t.status === "moving");

  return (
    <Dialog open={!!current} onOpenChange={(o) => !o && store.set({ sendToPhone: null })}>
      <DialogContent
        className="max-h-[92dvh] overflow-y-auto sm:max-w-md"
        // A stray click outside must not cut a running transfer; the × still does.
        onInteractOutside={(e) => sending && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Send to iPhone</DialogTitle>
          <DialogDescription>The exported file, byte for byte. The link works while this dialog is open.</DialogDescription>
        </DialogHeader>
        {r && <Body key={r.id} r={r} />}
      </DialogContent>
    </Dialog>
  );
}

function Body({ r }: { r: ExportResult }) {
  const [info, setInfo] = useState<BridgeInfo | null>(null);
  const [mode, setMode] = useState<LinkMode | null>(null);
  const file = useMemo(() => new File([r.blob], r.fileName, { type: r.blob.type }), [r]);

  useEffect(() => {
    let off = false;
    fetchBridgeInfo().then((i) => {
      if (off) return;
      const lan = !("error" in i) && i.addresses.length > 0;
      if (lan) setInfo(i);
      setMode(lan ? "lan" : "p2p");
    });
    return () => {
      off = true;
    };
  }, []);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center gap-3 rounded-lg border border-border bg-panel p-2.5">
        {r.kind === "image" ? (
          <img src={r.url} alt="" className="size-12 shrink-0 rounded-md bg-muted object-cover" />
        ) : (
          <video src={r.url} muted playsInline preload="metadata" className="size-12 shrink-0 rounded-md bg-muted object-cover" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium" title={r.fileName}>
            {r.fileName}
          </p>
          <p className="font-mono text-[10px] text-muted-foreground tabular-nums">
            {r.width && r.height ? `${r.width}×${r.height} · ` : ""}
            {formatBytes(r.bytes)}
          </p>
        </div>
        {r.hdr && (
          <Badge variant="outline" className="shrink-0 font-mono text-[9px] tracking-wider">
            {r.hdr === "hlg" ? "HLG 10-BIT" : "GAIN MAP"}
          </Badge>
        )}
      </div>
      {info && mode && <LinkModeSwitch value={mode} onChange={setMode} p2pLabel="One-tap (P2P)" />}
      {mode === null && <QrPending />}
      {mode === "lan" && info && <LanShare file={file} info={info} video={r.kind === "video"} />}
      {mode === "p2p" && <P2PShare file={file} video={r.kind === "video"} lanAvailable={!!info} />}
    </div>
  );
}

function LanShare({ file, info, video }: { file: File; info: BridgeInfo; video: boolean }) {
  const [id, setId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [addr, setAddr] = useState(0);

  useEffect(() => {
    let off = false;
    let mine: string | null = null;
    shareOverLan(file)
      .then((x) => {
        mine = x;
        if (off) void unshareLan(x);
        else setId(x);
      })
      .catch((e) => !off && setError(e instanceof Error ? e.message : "Could not share the file"));
    const revoke = () => {
      if (mine) void unshareLan(mine); // keepalive request: survives the tab closing
    };
    window.addEventListener("pagehide", revoke);
    return () => {
      off = true;
      window.removeEventListener("pagehide", revoke);
      revoke();
    };
  }, [file]);

  const host = info.addresses[addr] ?? info.addresses[0];
  const url = id ? `http://${host.address}:${info.port}/get?s=${id}` : null;

  if (error)
    return (
      <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-[12px] text-destructive">
        Couldn&apos;t prepare the link: {error}
      </p>
    );
  return (
    <>
      {url ? <QrPlate url={url} title="Scan to get the file over Wi-Fi" /> : <QrPending>Preparing the link…</QrPending>}
      <AddressPicker info={info} index={addr} onPick={setAddr} />
      <LinkRow text={`${host.address}:${info.port}/get`} url={url} />
      <p className="flex items-start gap-2 text-[12px] leading-snug text-muted-foreground">
        <Wifi className="mt-0.5 size-3.5 shrink-0 text-accent-gold" />
        <span>
          Phone on the same Wi-Fi.{" "}
          {video ? "There: Download → Files → Share → Save Video." : "There: touch and hold the picture → Save to Photos."} One-tap saving needs
          HTTPS, which the P2P page has.
        </span>
      </p>
    </>
  );
}

function P2PShare({ file, video, lanAvailable }: { file: File; video: boolean; lanAvailable: boolean }) {
  const host = useP2PHost();
  // If the hub had pairing open already, closing this dialog must leave it alone.
  const [startedHere] = useState(() => p2pHost.get().state === "off");
  const [share, setShare] = useState<{ id: string; key: string } | null>(null);
  const { page, recheck } = usePhonePage();

  useEffect(() => {
    const s = p2pHost.share(file);
    setShare(s);
    return () => {
      p2pHost.unshare(s.id);
      if (startedHere && !p2pHost.sharing && !p2pHost.busy) p2pHost.stop();
    };
  }, [file, startedHere]);

  const t = share ? host.transfers.find((x) => x.id === share.id) : undefined;
  const phone = share ? host.phones.find((p) => p.share === share.id) : undefined;
  const ready = page === "live" && host.state === "ready" && !!host.peerId && !!share;
  const url = ready ? getLink(host.peerId!, share.key, share.id) : null;

  return (
    <>
      {t?.status === "verified" ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={SPRING}
          className="flex flex-col items-center gap-2 rounded-xl border border-border bg-panel p-6 text-center"
        >
          <SuccessCheck size={40} />
          <p className="text-sm font-medium">On the phone, SHA-256 matches</p>
          <p className="text-[12px] leading-snug text-muted-foreground">Tap “Save to Photos” there, then “{video ? "Save Video" : "Save Image"}”.</p>
        </motion.div>
      ) : url ? (
        <>
          <QrPlate url={url} title="Scan to get the file over P2P" />
          <LinkRow text="P2P link · single file" url={url} />
        </>
      ) : (
        <P2PGate page={page} recheck={recheck} lanHint={lanAvailable} />
      )}
      <AnimatePresence initial={false}>
        {t && t.status !== "verified" && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={SPRING}>
            <TransferBar name={`To ${phone?.device ?? "phone"}`} done={t.moved} total={t.size} tone={t.status === "failed" ? "bad" : "gold"} note={t.status === "failed" ? "STOPPED" : undefined} />
            {t.error && <p className="mt-1 text-[11px] text-destructive">{t.error}</p>}
          </motion.div>
        )}
      </AnimatePresence>
      <p role="status" className="font-mono text-[10px] tracking-wider text-muted-foreground">
        {t?.status === "verified"
          ? "DELIVERED"
          : t?.status === "moving" && phone
            ? `SENDING${phone.route === "relay" ? " · RELAYED" : phone.route === "direct" ? " · DIRECT" : ""} · KEEP THIS TAB OPEN`
            : phone
              ? `${phone.device.toUpperCase()} CONNECTED`
              : ready
                ? "WAITING FOR PHONE · KEEP THIS TAB OPEN"
                : "OFFLINE"}
      </p>
      <P2PFootnote />
    </>
  );
}

function LinkRow({ text, url }: { text: string; url: string | null }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="truncate font-mono text-[10px] text-muted-foreground">{text}</span>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 shrink-0 text-[11px]"
        disabled={!url}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url!);
            notify.success("Link copied");
          } catch {
            notify.error("The browser blocked clipboard access");
          }
        }}
      >
        <Copy className="size-3" /> Copy link
      </Button>
    </div>
  );
}
