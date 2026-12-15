/**
 * KROMA LAN Bridge — server-side state for the wireless iPhone → desktop drop.
 *
 *  phone  ──POST /api/bridge/upload (chunked, token)──▶  .kroma/incoming/<id>.part
 *  desktop ◀──SSE /api/bridge/events (loopback)── "progress" / "file"
 *  desktop ──GET /api/bridge/file/<id> (loopback)──▶ original bytes → WebGL workspace
 *  desktop ──POST /api/bridge/share (loopback)──▶ .kroma/outbox/<id> ──GET share/<id>/file──▶ phone
 *
 * Bytes are never transcoded: chunks are appended verbatim and served back
 * verbatim. State lives on globalThis so it survives dev HMR.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

/** Phone → server chunk size (kept under any proxy body limits). */
export const CHUNK_BYTES = 4 * 1024 * 1024;
export const MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024;
export const ALLOWED_EXT = /\.(jpe?g|png|heic|heif|dng|webp|avif|tiff?|mov|mp4|m4v)$/i;
const UPLOAD_TTL_MS = 60 * 60 * 1000;
const READY_TTL_MS = 24 * 60 * 60 * 1000;
const SHARE_TTL_MS = 6 * 60 * 60 * 1000;

export type BridgeEvent =
  | { type: "hello"; device: string }
  | { type: "progress"; id: string; name: string; received: number; total: number }
  | { type: "file"; id: string; name: string; size: number; mime: string }
  | { type: "error"; id: string; name: string; message: string };

interface Upload {
  id: string;
  name: string;
  mime: string;
  size: number;
  received: number;
  nextChunk: number;
  path: string;
  touched: number;
}

export interface ReadyFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  path: string;
  at: number;
}

interface BridgeState {
  token: string;
  uploads: Map<string, Upload>;
  ready: Map<string, ReadyFile>;
  /** Desktop → phone: exports offered through "Send to iPhone (QR)". */
  shares: Map<string, ReadyFile>;
  listeners: Set<(e: BridgeEvent) => void>;
}

const ROOT = path.join(process.cwd(), ".kroma");
const INCOMING = path.join(ROOT, "incoming");
const OUTBOX = path.join(ROOT, "outbox");
const TOKEN_FILE = path.join(ROOT, "bridge.json");

function loadToken(): string {
  try {
    const t = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8")).token;
    if (typeof t === "string" && /^[a-f0-9]{32}$/.test(t)) return t;
  } catch {
    /* first run */
  }
  return writeToken();
}

function writeToken(): string {
  const token = randomBytes(16).toString("hex");
  fs.mkdirSync(ROOT, { recursive: true });
  fs.writeFileSync(TOKEN_FILE, JSON.stringify({ token, createdAt: new Date().toISOString() }));
  return token;
}

const g = globalThis as typeof globalThis & { __kromaBridge?: BridgeState };

export function bridge(): BridgeState {
  if (!g.__kromaBridge) {
    fs.mkdirSync(INCOMING, { recursive: true });
    // Shares don't outlive the process that issued their ids: clear leftovers.
    fs.rmSync(OUTBOX, { recursive: true, force: true });
    fs.mkdirSync(OUTBOX, { recursive: true });
    g.__kromaBridge = { token: loadToken(), uploads: new Map(), ready: new Map(), shares: new Map(), listeners: new Set() };
  }
  return g.__kromaBridge;
}

export function rotateToken(): string {
  const b = bridge();
  b.token = writeToken();
  return b.token;
}

export function emit(e: BridgeEvent) {
  for (const l of bridge().listeners) {
    try {
      l(e);
    } catch {
      /* listener gone */
    }
  }
}

// ------------------------------------------------------------- security --
export function tokenOk(candidate: string | null | undefined): boolean {
  if (!candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(bridge().token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** server.mjs sets KROMA_SERVER=1 and overwrites x-kroma-remote on every request. */
export const customServer = () => process.env.KROMA_SERVER === "1";

/**
 * True only for requests whose TCP peer is this machine. Without the custom
 * server the peer address is unknowable (headers are spoofable), so the
 * desktop-side bridge endpoints refuse to run at all.
 */
export function isLoopback(req: Request): boolean {
  if (!customServer()) return false;
  const remote = req.headers.get("x-kroma-remote") ?? "";
  return remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
}

/** DNS-rebinding guard: the Host header must be loopback or one of our own LAN IPs. */
export function hostOk(req: Request): boolean {
  const raw = (req.headers.get("host") || "").toLowerCase();
  const host = raw.startsWith("[") ? raw.slice(0, raw.indexOf("]") + 1) : raw.replace(/:\d+$/, "");
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return true;
  return lanAddresses().some((a) => a.address === host);
}

/** Desktop-only endpoints: loopback peer, sane Host, never cross-site. */
export function desktopGuard(req: Request): Response | null {
  if (!customServer())
    return json({ error: "LAN bridge needs the KROMA server — start with `npm run dev` or `npm start`." }, 503);
  if (!hostOk(req) || !isLoopback(req)) return json({ error: "Forbidden" }, 403);
  if (req.headers.get("sec-fetch-site") === "cross-site") return json({ error: "Forbidden" }, 403);
  return null;
}

/** Phone-side endpoints: valid token + sane Host. */
export function phoneGuard(req: Request, token: string | null): Response | null {
  if (!customServer()) return json({ error: "Bridge offline" }, 503);
  if (!hostOk(req)) return json({ error: "Forbidden" }, 403);
  if (!tokenOk(token)) return json({ error: "Session expired — rescan the QR code on your desktop." }, 401);
  return null;
}

export function sanitizeName(raw: string): string {
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    /* keep raw */
  }
  name = path.basename(name.replace(/\\/g, "/")).replace(/[\x00-\x1f<>:"|?*]/g, "_").trim();
  return name.slice(-180) || "upload.bin";
}

// ------------------------------------------------------------- network --
export interface LanAddress {
  name: string;
  address: string;
  preferred: boolean;
}

const VIRTUAL = /(vethernet|virtualbox|vmware|vbox|docker|wsl|hyper-v|loopback|tailscale|zerotier|utun|bridge|npcap|warp|mullvad|wireguard)/i;

export function lanAddresses(): LanAddress[] {
  const out: LanAddress[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family !== "IPv4" || i.internal) continue;
      const privateRange = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address);
      out.push({ name, address: i.address, preferred: privateRange && !VIRTUAL.test(name) });
    }
  }
  // Wi-Fi / Ethernet on 192.168.x first: that's where phones live.
  return out.sort(
    (a, b) =>
      Number(b.preferred) - Number(a.preferred) ||
      Number(/wi-?fi|wlan|wireless/i.test(b.name)) - Number(/wi-?fi|wlan|wireless/i.test(a.name)) ||
      Number(b.address.startsWith("192.168.")) - Number(a.address.startsWith("192.168.")),
  );
}

// ------------------------------------------------------------- uploads --
function sweep() {
  const b = bridge();
  const now = Date.now();
  for (const [id, u] of b.uploads) {
    if (now - u.touched > UPLOAD_TTL_MS) {
      fs.rm(u.path, { force: true }, () => 0);
      b.uploads.delete(id);
    }
  }
  for (const [id, f] of b.ready) {
    if (now - f.at > READY_TTL_MS) {
      fs.rm(f.path, { force: true }, () => 0);
      b.ready.delete(id);
    }
  }
  for (const [id, f] of b.shares) if (now - f.at > SHARE_TTL_MS) removeShare(id);
}

export class BridgeError extends Error {
  constructor(
    message: string,
    public status: number,
    public expected?: number,
  ) {
    super(message);
  }
}

export interface ChunkMeta {
  id: string;
  name: string;
  mime: string;
  size: number;
  index: number;
  count: number;
}

export async function appendChunk(meta: ChunkMeta, chunk: Uint8Array): Promise<{ done: boolean; received: number }> {
  sweep();
  const b = bridge();
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(meta.id)) throw new BridgeError("Bad upload id", 400);
  if (!ALLOWED_EXT.test(meta.name)) throw new BridgeError("File type not allowed", 415);
  if (!(meta.size > 0) || meta.size > MAX_FILE_BYTES) throw new BridgeError("File too large", 413);
  if (!(meta.count >= 1) || meta.index < 0 || meta.index >= meta.count) throw new BridgeError("Bad chunk index", 400);

  let u = b.uploads.get(meta.id);
  if (!u) {
    if (meta.index !== 0) throw new BridgeError("Unknown upload — restart from chunk 0", 409, 0);
    u = {
      id: meta.id,
      name: meta.name,
      mime: meta.mime,
      size: meta.size,
      received: 0,
      nextChunk: 0,
      path: path.join(INCOMING, `${meta.id}.part`),
      touched: Date.now(),
    };
    fs.writeFileSync(u.path, new Uint8Array(0));
    b.uploads.set(u.id, u);
  }
  if (meta.index < u.nextChunk) return { done: false, received: u.received }; // duplicate retry: idempotent
  if (meta.index > u.nextChunk) throw new BridgeError("Out-of-order chunk", 409, u.nextChunk);
  if (u.received + chunk.byteLength > u.size) throw new BridgeError("More bytes than declared", 400);

  await fs.promises.appendFile(u.path, chunk);
  u.received += chunk.byteLength;
  u.nextChunk++;
  u.touched = Date.now();
  emit({ type: "progress", id: u.id, name: u.name, received: u.received, total: u.size });

  if (u.nextChunk === meta.count) {
    b.uploads.delete(u.id);
    if (u.received !== u.size) {
      fs.rm(u.path, { force: true }, () => 0);
      emit({ type: "error", id: u.id, name: u.name, message: "Size mismatch" });
      throw new BridgeError("Size mismatch — upload discarded", 400);
    }
    const finalPath = path.join(INCOMING, u.id);
    await fs.promises.rename(u.path, finalPath);
    const file: ReadyFile = { id: u.id, name: u.name, mime: u.mime, size: u.size, path: finalPath, at: Date.now() };
    b.ready.set(file.id, file);
    emit({ type: "file", id: file.id, name: file.name, size: file.size, mime: file.mime });
    return { done: true, received: u.received };
  }
  return { done: false, received: u.received };
}

export function takeReady(id: string): ReadyFile | undefined {
  return bridge().ready.get(id);
}

export function removeReady(id: string) {
  const f = bridge().ready.get(id);
  if (!f) return false;
  bridge().ready.delete(id);
  fs.rm(f.path, { force: true }, () => 0);
  return true;
}

// -------------------------------------------- shares (desktop → phone) --
/**
 * The 128-bit id is the capability: whoever scanned the QR can fetch this one
 * file, nothing else. It never grants upload rights or access to other files.
 */
export async function createShare(name: string, mime: string, body: ReadableStream<Uint8Array>): Promise<ReadyFile> {
  sweep();
  if (!ALLOWED_EXT.test(name)) throw new BridgeError("File type not allowed", 415);
  const id = randomBytes(16).toString("hex");
  const file = path.join(OUTBOX, id);
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.byteLength;
      cb(size > MAX_FILE_BYTES ? new BridgeError("File too large", 413) : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(body as never), limit, fs.createWriteStream(file));
    if (!size) throw new BridgeError("Empty file", 400);
  } catch (err) {
    fs.rm(file, { force: true }, () => 0);
    throw err;
  }
  const share: ReadyFile = { id, name, mime, size, path: file, at: Date.now() };
  bridge().shares.set(id, share);
  return share;
}

export function getShare(id: string): ReadyFile | undefined {
  sweep();
  return /^[a-f0-9]{32}$/.test(id) ? bridge().shares.get(id) : undefined;
}

export function removeShare(id: string): boolean {
  const f = bridge().shares.get(id);
  if (!f) return false;
  bridge().shares.delete(id);
  fs.rm(f.path, { force: true }, () => 0);
  return true;
}

/** Phone side of a share: the id authorises, so only the Host needs checking. */
export function shareGuard(req: Request): Response | null {
  if (!customServer()) return json({ error: "Bridge offline" }, 503);
  if (!hostOk(req)) return json({ error: "Forbidden" }, 403);
  return null;
}

/** Single-range parser (`bytes=a-b`, `a-`, `-n`). null = no/ignored header, "bad" = 416. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null | "bad" {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start > end || start >= size ? "bad" : { start, end };
}

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
