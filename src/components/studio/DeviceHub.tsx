"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";
import {
  ClipboardPaste,
  CloudOff,
  Copy,
  FolderSearch,
  Globe,
  HardDriveDownload,
  Loader2,
  MousePointerClick,
  RefreshCw,
  Smartphone,
  Square,
  Usb,
  Wifi,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { IS_STATIC, p2pBase } from "@/lib/runtime";
import { cn } from "@/lib/utils";
import { importFiles } from "./actions";
import { checkPhonePage, dropLink, fetchBridgeInfo, p2pHost, rotateBridgeToken, type BridgeInfo } from "./bridgeClient";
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
        <div className="grid gap-4 md:grid-cols-3">{open && <PhoneChannel />}<FolderChannel /><DropChannel /></div>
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

// ------------------------------------------------------ phone link: shared --
export type LinkMode = "lan" | "p2p";

const segment = "h-8 flex-1 text-[11px] data-[state=on]:border-accent-gold/70 data-[state=on]:bg-accent-gold/10";

/** "Same Wi-Fi" ↔ "Anywhere (P2P)". Also used by the Send to iPhone dialog. */
export function LinkModeSwitch({ value, onChange, p2pLabel = "Anywhere (P2P)" }: { value: LinkMode; onChange: (m: LinkMode) => void; p2pLabel?: string }) {
  return (
    <ToggleGroup
      type="single"
      size="sm"
      variant="outline"
      value={value}
      onValueChange={(v) => v && onChange(v as LinkMode)}
      aria-label="Phone connection"
      className="w-full"
    >
      <ToggleGroupItem value="lan" className={segment}>
        <Wifi className="size-3" /> Same Wi-Fi
      </ToggleGroupItem>
      <ToggleGroupItem value="p2p" className={segment}>
        <Globe className="size-3" /> {p2pLabel}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

export function QrPlate({ url, title }: { url: string; title: string }) {
  return (
    <motion.div
      key={url}
      initial={{ opacity: 0, scale: 0.94, filter: "blur(6px)" }}
      animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
      transition={SPRING}
      data-link={process.env.NODE_ENV !== "production" ? url : undefined}
      className="mx-auto w-full max-w-[220px] rounded-xl bg-white p-3 shadow-sm"
    >
      {/* Always dark-on-white: phone cameras read it reliably in both themes. */}
      <QRCodeSVG value={url} size={512} level="M" marginSize={0} className="size-full" bgColor="#FFFFFF" fgColor="#09090B" title={title} />
    </motion.div>
  );
}

/** Same footprint as the QR, so the card doesn't jump while it loads. */
export function QrPending({ children }: { children?: React.ReactNode }) {
  return (
    <div className="mx-auto grid aspect-square w-full max-w-[220px] place-items-center rounded-xl border border-border p-4 text-center">
      <span className="flex flex-col items-center gap-2 text-[12px] leading-snug text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
        {children}
      </span>
    </div>
  );
}

export function AddressPicker({ info, index, onPick }: { info: BridgeInfo; index: number; onPick: (i: number) => void }) {
  if (info.addresses.length < 2) return null;
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label="Network address">
      {info.addresses.map((x, i) => (
        <button
          key={x.address}
          type="button"
          aria-pressed={i === index}
          onClick={() => onPick(i)}
          className={cn(
            "rounded-md border px-1.5 py-0.5 font-mono text-[10px] tabular-nums",
            i === index ? "border-accent-gold text-foreground" : "border-border text-muted-foreground",
          )}
          title={x.name}
        >
          {x.address}
        </button>
      ))}
    </div>
  );
}

export const useP2PHost = () => useSyncExternalStore(p2pHost.subscribe, p2pHost.get, p2pHost.getServer);

type PhonePage = "checking" | Awaited<ReturnType<typeof checkPhonePage>>;

/** Brings the P2P host online, but only after the hosted phone page answered. */
export function usePhonePage(): { page: PhonePage; recheck: () => void } {
  const [page, setPage] = useState<PhonePage>("checking");
  const [n, setN] = useState(0);
  useEffect(() => {
    let off = false;
    setPage("checking");
    checkPhonePage().then((p) => {
      if (off) return;
      setPage(p);
      if (p === "live") p2pHost.start();
    });
    return () => {
      off = true;
    };
  }, [n]);
  return { page, recheck: () => setN((x) => x + 1) };
}

const phonePageHost = () => p2pBase().replace(/^https?:\/\//, "");

/** Everything that can stand between the user and a P2P QR code. Null = ready. */
export function P2PGate({ page, recheck, lanHint }: { page: PhonePage; recheck: () => void; lanHint: boolean }) {
  const host = useP2PHost();
  if (page === "checking") return <QrPending>Checking the phone page…</QrPending>;
  if (page === "live" && host.state === "ready") return null;
  if (page === "live" && host.state !== "error" && !host.error) return <QrPending>Contacting the pairing service…</QrPending>;
  const [title, body] =
    page === "missing"
      ? ["The phone page isn't online yet", `P2P opens ${phonePageHost()} on the phone, and that page didn't answer. It goes live with the first GitHub Pages deploy.`]
      : page === "offline"
        ? ["This computer is offline", "P2P needs internet access on both devices to introduce them."]
        : ["Pairing service unreachable", host.error ?? "Try again in a moment."];
  return (
    <div role="status" className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border p-3 text-[12px] leading-snug">
      <CloudOff className="size-4 text-muted-foreground" />
      <p className="font-medium">{title}</p>
      <p className="break-words text-muted-foreground">
        {body}
        {lanHint && " Same Wi-Fi works without it."}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="h-7 text-[11px]"
        onClick={() => {
          if (page === "live") p2pHost.start();
          else recheck();
        }}
      >
        <RefreshCw className="size-3" /> Check again
      </Button>
    </div>
  );
}

/** What exactly leaves the two devices in P2P mode (peerjs defaults, see lib/p2p/protocol.ts). */
export function P2PFootnote() {
  return (
    <p className="text-[11px] leading-snug text-muted-foreground">
      Encrypted end to end between phone and computer. The PeerJS broker and a Google STUN server only help them find each other; they see IP
      addresses, not files. If there is no direct route, a PeerJS relay passes the encrypted stream on without being able to read it.
    </p>
  );
}

export function TransferBar({ name, done, total, note, tone = "gold" }: { name: string; done: number; total: number; note?: string; tone?: "gold" | "ok" | "bad" }) {
  const pct = (done / Math.max(1, total)) * 100;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between gap-2 text-[11px]">
        <span className="truncate">{name}</span>
        <span className={cn("shrink-0 font-mono tabular-nums", tone === "ok" ? "text-emerald-600 dark:text-emerald-400" : tone === "bad" ? "text-destructive" : "text-muted-foreground")}>
          {note ?? `${Math.floor(pct)}%`}
        </span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <motion.div
          className={cn("h-full", tone === "ok" ? "bg-emerald-500" : tone === "bad" ? "bg-destructive" : "bg-accent-gold")}
          initial={false}
          animate={{ width: `${pct}%` }}
          transition={{ type: "tween", duration: 0.2 }}
        />
      </div>
    </div>
  );
}

const listMotion = {
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: "auto" },
  exit: { opacity: 0, height: 0 },
  transition: SPRING,
} as const;

const copyLink = async (url: string) => {
  try {
    await navigator.clipboard.writeText(url);
    notify.success("Drop link copied");
  } catch {
    notify.error("The browser blocked clipboard access");
  }
};

// ---------------------------------------------------------- 1 · phone --
function PhoneChannel() {
  const bridge = useStudio((s) => s.bridge);
  const host = useP2PHost();
  const [info, setInfo] = useState<BridgeInfo | null>(null);
  const [lanError, setLanError] = useState<string | null>(null);
  const [mode, setMode] = useState<LinkMode>(() => (p2pHost.get().state === "off" ? "lan" : "p2p"));

  useEffect(() => {
    let off = false;
    fetchBridgeInfo().then((r) => {
      if (off) return;
      if ("error" in r) {
        setLanError(r.error);
        setMode("p2p");
      } else setInfo(r);
    });
    return () => {
      off = true;
    };
  }, []);

  const pick = (m: LinkMode) => {
    setMode(m);
    // Back to LAN: leave the broker again, unless something is still moving.
    if (m === "lan" && !p2pHost.busy && !p2pHost.sharing) p2pHost.stop();
  };

  return (
    <Card
      n={1}
      icon={<Smartphone className="size-4" />}
      title="iPhone → computer"
      sub={
        mode === "lan"
          ? "Scan with the iPhone camera. Same Wi-Fi network; files go straight to this PC — no cloud, no re-encoding."
          : "Scan with the iPhone camera from any network. Files travel straight to this tab, are SHA-256 checked and never re-encoded."
      }
      live={mode === "lan" ? bridge.status === "online" && !!bridge.device : host.phones.some((p) => !p.share)}
    >
      {info && <LinkModeSwitch value={mode} onChange={pick} />}
      {mode === "lan" ? <LanPairing info={info} setInfo={setInfo} /> : <P2PPairing lanAvailable={!!info} lanError={IS_STATIC ? null : lanError} />}
    </Card>
  );
}

function LanPairing({ info, setInfo }: { info: BridgeInfo | null; setInfo: React.Dispatch<React.SetStateAction<BridgeInfo | null>> }) {
  const bridge = useStudio((s) => s.bridge);
  const [addr, setAddr] = useState(0);
  const a = info?.addresses[addr] ?? info?.addresses[0];
  const url = info && a ? `http://${a.address}:${info.port}/drop?token=${info.token}` : null;
  const incoming = Object.entries(bridge.incoming);

  return (
    <>
      {!info ? (
        <QrPending />
      ) : !url ? (
        <div className="grid place-items-center rounded-lg border border-dashed border-border p-4 text-center text-[12px] text-muted-foreground">
          No LAN address found — connect this PC to Wi-Fi or Ethernet.
        </div>
      ) : (
        <>
          <QrPlate url={url} title="Scan to open KROMA Drop" />
          <AddressPicker info={info} index={addr} onPick={setAddr} />
          <p className="truncate font-mono text-[10px] text-muted-foreground" title={url}>
            {a?.address}:{info.port}/drop
          </p>
          <PairingButtons
            url={url}
            onNew={async () => {
              const t = await rotateBridgeToken();
              if (t) setInfo((i) => (i ? { ...i, token: t } : i));
              notify.info("New session — previously scanned phones are disconnected");
            }}
          />
        </>
      )}
      <StatusRow received={bridge.received}>
        {bridge.status === "online" ? (bridge.device ? `${bridge.device.toUpperCase()} PAIRED` : "WAITING FOR PHONE") : bridge.status.toUpperCase()}
      </StatusRow>
      <AnimatePresence initial={false}>
        {incoming.map(([id, f]) => (
          <motion.div key={id} {...listMotion}>
            <TransferBar name={f.name} done={f.received} total={f.total} />
          </motion.div>
        ))}
      </AnimatePresence>
    </>
  );
}

function P2PPairing({ lanAvailable, lanError }: { lanAvailable: boolean; lanError: string | null }) {
  const host = useP2PHost();
  const received = useStudio((s) => s.bridge.received);
  const { page, recheck } = usePhonePage();
  const ready = page === "live" && host.state === "ready";
  const url = ready && host.peerId && host.dropKey ? dropLink(host.peerId, host.dropKey) : null;
  const phones = host.phones.filter((p) => !p.share);
  const incoming = host.transfers.filter((t) => t.dir === "in").slice(0, 4);
  const moving = incoming.some((t) => t.status === "moving");

  const status = !ready
    ? phones.length
      ? "PAIRED"
      : "OFFLINE"
    : !phones.length
      ? moving
        ? "PHONE DISCONNECTED"
        : "WAITING FOR PHONE"
      : moving
        ? "RECEIVING"
        : `${phones.length > 1 ? `${phones.length} PHONES` : phones[0].device.toUpperCase()} PAIRED${phones[0].route === "relay" ? " · RELAYED" : phones[0].route === "direct" ? " · DIRECT" : ""}`;

  return (
    <>
      {url ? (
        <>
          <QrPlate url={url} title="Scan to open KROMA Drop (P2P)" />
          <p className="truncate font-mono text-[10px] text-muted-foreground">{phonePageHost()}/drop</p>
          <PairingButtons
            url={url}
            onNew={() => {
              p2pHost.newSession();
              notify.info("New session — previously scanned phones are disconnected");
            }}
          />
        </>
      ) : (
        <P2PGate page={page} recheck={recheck} lanHint={lanAvailable} />
      )}
      <StatusRow received={received}>{status}</StatusRow>
      <AnimatePresence initial={false}>
        {incoming.map((t) => (
          <motion.div key={t.id} {...listMotion}>
            <TransferBar
              name={t.name}
              done={t.moved}
              total={t.size}
              tone={t.status === "verified" ? "ok" : t.status === "failed" ? "bad" : "gold"}
              note={t.status === "verified" ? "SHA-256 ✓" : t.status === "failed" ? "FAILED" : undefined}
            />
            {t.error && <p className="mt-1 text-[11px] text-destructive">{t.error}</p>}
          </motion.div>
        ))}
      </AnimatePresence>
      <P2PFootnote />
      {lanError && <p className="text-[11px] leading-snug text-muted-foreground">Same-Wi-Fi pairing is off: {lanError}</p>}
    </>
  );
}

function PairingButtons({ url, onNew }: { url: string; onNew: () => void }) {
  return (
    <div className="flex gap-1.5">
      <Button variant="outline" size="sm" className="h-7 flex-1 text-[11px]" onClick={() => copyLink(url)}>
        <Copy className="size-3" /> Copy link
      </Button>
      <Button variant="ghost" size="sm" className="h-7 text-[11px]" title="Invalidate the old QR code" onClick={onNew}>
        <RefreshCw className="size-3" /> New session
      </Button>
    </div>
  );
}

function StatusRow({ received, children }: { received: number; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 font-mono text-[10px] tracking-wider text-muted-foreground">
      <span role="status">{children}</span>
      <span className="shrink-0 tabular-nums">
        <NumberPop value={received} /> RECEIVED
      </span>
    </div>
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
        can&apos;t open. Use channel 1, or import to a folder with the Windows Photos app and watch that folder.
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
