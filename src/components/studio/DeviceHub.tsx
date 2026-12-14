"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";
import {
  ClipboardPaste,
  Copy,
  FolderSearch,
  HardDriveDownload,
  Loader2,
  MousePointerClick,
  RefreshCw,
  Square,
  Usb,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { importFiles } from "./actions";
import { fetchBridgeInfo, rotateBridgeToken, type BridgeInfo } from "./bridgeClient";
import { pickAndWatch, rescanNow, resumeWatching, stopWatching, supportsFolderWatch } from "./folderWatch";
import { store, useStudio } from "./store";
import { notify } from "./motion/MotionToast";
import { SPRING } from "./motion/spring";
import { NumberPop } from "./motion/NumberPop";

const label = "font-mono text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase";

export function DeviceHub() {
  const open = useStudio((s) => s.hubOpen);
  return (
    <Dialog open={open} onOpenChange={(o) => store.set({ hubOpen: o })}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Device &amp; Media Hub
            <span className="rounded-full border border-accent-gold/40 px-2 py-0.5 font-mono text-[9px] tracking-widest text-accent-gold">
              LOSSLESS INGEST
            </span>
          </DialogTitle>
          <DialogDescription>
            Three zero-compression channels, all live at once — use whichever is fastest right now. Originals are never re-encoded.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-3">{open && <WifiChannel />}<FolderChannel /><DropChannel /></div>
      </DialogContent>
    </Dialog>
  );
}

function Card({ n, icon, title, sub, children, live }: { n: number; icon: React.ReactNode; title: string; sub: string; children: React.ReactNode; live?: boolean }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-panel p-4">
      <header className="flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-background">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className={label}>Channel {n}</p>
          <h3 className="text-sm font-semibold">{title}</h3>
        </div>
        {live && (
          <span className="relative mt-1 flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
          </span>
        )}
      </header>
      <p className="text-[12px] leading-snug text-muted-foreground">{sub}</p>
      {children}
    </section>
  );
}

// ------------------------------------------------------------- Wi-Fi --
function WifiChannel() {
  const bridge = useStudio((s) => s.bridge);
  const [info, setInfo] = useState<BridgeInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [addr, setAddr] = useState(0);

  const load = useCallback(async () => {
    const r = await fetchBridgeInfo();
    if ("error" in r) setError(r.error);
    else {
      setInfo(r);
      setError(null);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const a = info?.addresses[addr] ?? info?.addresses[0];
  const url = info && a ? `http://${a.address}:${info.port}/drop?token=${info.token}` : null;
  const incoming = Object.entries(bridge.incoming);

  return (
    <Card
      n={1}
      icon={<Wifi className="size-4" />}
      title="iPhone → PC over Wi-Fi"
      sub="Scan with the iPhone camera. Same Wi-Fi network; files go straight to this PC — no cloud, no re-encoding."
      live={bridge.status === "online" && !!bridge.device}
    >
      {error ? (
        <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">
          <WifiOff className="size-4" />
          <p>{error}</p>
          <p className="font-mono text-[11px]">npm run dev → open http://localhost:3000</p>
        </div>
      ) : !info || !url ? (
        <div className="grid aspect-square place-items-center rounded-lg border border-border">
          {info && !info.addresses.length ? (
            <p className="p-4 text-center text-[12px] text-muted-foreground">No LAN address found — connect this PC to Wi-Fi or Ethernet.</p>
          ) : (
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          )}
        </div>
      ) : (
        <>
          <motion.div
            key={url}
            initial={{ opacity: 0, scale: 0.94, filter: "blur(6px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            transition={SPRING}
            className="mx-auto w-full max-w-[220px] rounded-xl bg-white p-3 shadow-sm"
          >
            {/* Always dark-on-white: phone cameras read it reliably in both themes. */}
            <QRCodeSVG value={url} size={512} level="M" marginSize={0} className="size-full" bgColor="#FFFFFF" fgColor="#09090B" title="Scan to open KROMA Drop" />
          </motion.div>
          {info.addresses.length > 1 && (
            <div className="flex flex-wrap gap-1">
              {info.addresses.map((x, i) => (
                <button
                  key={x.address}
                  type="button"
                  onClick={() => setAddr(i)}
                  className={cn(
                    "rounded-md border px-1.5 py-0.5 font-mono text-[10px] tabular-nums",
                    i === addr ? "border-accent-gold text-foreground" : "border-border text-muted-foreground",
                  )}
                  title={x.name}
                >
                  {x.address}
                </button>
              ))}
            </div>
          )}
          <p className="truncate font-mono text-[10px] text-muted-foreground" title={url}>
            {a?.address}:{info.port}/drop
          </p>
          <div className="flex gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-7 flex-1 text-[11px]"
              onClick={async () => {
                await navigator.clipboard.writeText(url).catch(() => 0);
                notify.success("Drop link copied");
              }}
            >
              <Copy className="size-3" /> Copy link
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-[11px]"
              title="Invalidate the old QR code"
              onClick={async () => {
                const t = await rotateBridgeToken();
                if (t) setInfo((i) => (i ? { ...i, token: t } : i));
                notify.info("New session — previously scanned phones are disconnected");
              }}
            >
              <RefreshCw className="size-3" /> New session
            </Button>
          </div>
        </>
      )}
      <div className="flex items-center justify-between font-mono text-[10px] tracking-wider text-muted-foreground">
        <span>
          {bridge.status === "online" ? (bridge.device ? `${bridge.device.toUpperCase()} PAIRED` : "WAITING FOR PHONE") : bridge.status.toUpperCase()}
        </span>
        <span className="tabular-nums">
          <NumberPop value={bridge.received} /> RECEIVED
        </span>
      </div>
      <AnimatePresence initial={false}>
        {incoming.map(([id, f]) => (
          <motion.div key={id} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={SPRING} className="flex flex-col gap-1">
            <div className="flex justify-between gap-2 text-[11px]">
              <span className="truncate">{f.name}</span>
              <span className="font-mono tabular-nums text-muted-foreground">{Math.round((f.received / Math.max(1, f.total)) * 100)}%</span>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-muted">
              <motion.div className="h-full bg-accent-gold" animate={{ width: `${(f.received / Math.max(1, f.total)) * 100}%` }} transition={{ type: "tween", duration: 0.2 }} />
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </Card>
  );
}

// ---------------------------------------------------------- USB-C --
function FolderChannel() {
  const w = useStudio((s) => s.watch);
  const fallback = useRef<HTMLInputElement>(null);
  const [supported, setSupported] = useState(true);
  useEffect(() => setSupported(supportsFolderWatch()), []);

  return (
    <Card
      n={2}
      icon={<Usb className="size-4" />}
      title="USB-C drive / folder watcher"
      sub="Pick an SD card, a camera in USB storage mode or your phone-import folder. New DNG / HEIC / JPG / MOV files stream into the filmstrip as they land."
      live={w.active}
    >
      {w.active ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <div className="flex items-center gap-2 text-[13px] font-medium">
            <FolderSearch className="size-4 text-accent-gold" />
            <span className="truncate">{w.name}</span>
          </div>
          <div className="grid grid-cols-2 gap-2 font-mono text-[10px] tracking-wider text-muted-foreground">
            <span>
              <NumberPop value={w.files} /> MEDIA FILES
            </span>
            <span>
              <NumberPop value={w.imported} /> IMPORTED
            </span>
          </div>
          <p className="font-mono text-[10px] text-muted-foreground">Polling every 3 s{w.lastScan ? ` · last ${new Date(w.lastScan).toLocaleTimeString()}` : ""}</p>
          <div className="flex gap-1.5">
            <Button variant="outline" size="sm" className="h-7 flex-1 text-[11px]" onClick={() => rescanNow()}>
              <RefreshCw className="size-3" /> Rescan
            </Button>
            <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => stopWatching(true)}>
              <Square className="size-3" /> Stop
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {supported ? (
            <Button className="h-10" onClick={() => pickAndWatch()}>
              <HardDriveDownload className="size-4" /> Watch folder / USB-C drive
            </Button>
          ) : (
            <Button className="h-10" onClick={() => fallback.current?.click()}>
              <HardDriveDownload className="size-4" /> Import a folder
            </Button>
          )}
          {w.canResume && w.name && (
            <Button variant="outline" size="sm" className="h-8 text-[11px]" onClick={() => resumeWatching()}>
              <RefreshCw className="size-3" /> Resume watching “{w.name}”
            </Button>
          )}
          {!supported && <p className="text-[11px] text-muted-foreground">Live watching needs Chrome or Edge; this browser imports the folder once.</p>}
        </div>
      )}
      {w.error && <p className="text-[11px] text-destructive">{w.error}</p>}
      <p className="rounded-lg bg-muted/60 px-2.5 py-2 text-[11px] leading-snug text-muted-foreground">
        <span className="font-medium text-foreground">iPhone over cable on Windows</span> mounts as a media device (MTP), which browsers
        can&apos;t open. Use the Wi-Fi bridge, or import to a folder with the Windows Photos app and watch that folder.
      </p>
      <input
        ref={fallback}
        type="file"
        multiple
        hidden
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []).filter((f) => /\.(dng|heic|heif|jpe?g|png|webp|avif|tiff?|mov|mp4|m4v)$/i.test(f.name));
          if (files.length) importFiles(files, "folder");
          e.target.value = "";
        }}
      />
    </Card>
  );
}

// ------------------------------------------------------ Drop / paste --
function DropChannel() {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const pasteNow = async () => {
    try {
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const it of items) {
        const type = it.types.find((t) => t.startsWith("image/"));
        if (type) {
          const blob = await it.getType(type);
          files.push(new File([blob], `Pasted_${Date.now()}.${type.split("/")[1] || "png"}`, { type }));
        }
      }
      if (files.length) {
        store.set({ hubOpen: false });
        importFiles(files, "paste");
      } else notify.info("No image on the clipboard");
    } catch {
      notify.info("Press Ctrl+V / ⌘V anywhere in the studio to paste");
    }
  };

  return (
    <Card
      n={3}
      icon={<MousePointerClick className="size-4" />}
      title="Drag, drop & paste"
      sub="Drop files or whole folders anywhere on the studio, or paste a screenshot with Ctrl+V / ⌘V."
    >
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={() => setOver(false)}
        className={cn(
          "grid min-h-36 flex-1 place-items-center rounded-lg border border-dashed p-4 text-center transition-colors",
          over ? "border-accent-gold bg-accent-gold/5" : "border-border hover:border-foreground/30",
        )}
      >
        <span className="flex flex-col items-center gap-1.5">
          <span className="text-sm font-medium">Drop files or folders</span>
          <span className="font-mono text-[10px] tracking-wider text-muted-foreground">DNG · HEIC · JPG · PNG · MOV · MP4 · .CUBE</span>
          <span className="text-[11px] text-muted-foreground underline underline-offset-2">or browse</span>
        </span>
      </button>
      <Button variant="outline" size="sm" className="h-8 text-[11px]" onClick={pasteNow}>
        <ClipboardPaste className="size-3.5" /> Paste from clipboard
        <kbd className="ml-auto rounded border border-border px-1 font-mono text-[9px]">Ctrl V</kbd>
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept="image/*,video/*,.heic,.heif,.dng,.cube,.json"
        onChange={(e) => {
          if (e.target.files?.length) {
            importFiles(e.target.files);
            store.set({ hubOpen: false });
          }
          e.target.value = "";
        }}
      />
    </Card>
  );
}
