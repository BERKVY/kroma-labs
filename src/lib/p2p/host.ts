/**
 * Studio side of the P2P link. Nothing here runs, and no server is contacted, until
 * `start()` is called by an explicit user action (or by the hub when no LAN bridge exists).
 */
import type { DataConnection, Peer } from "peerjs";
import { Channel, Incoming, Outgoing } from "./channel";
import {
  AUTH_TIMEOUT_MS,
  P2PError,
  PROTOCOL,
  asP2PError,
  constantTimeEqual,
  fingerprint,
  parseControl,
  proofOf,
  randomHex,
  type Device,
} from "./protocol";
import { routeOf, type Route } from "./route";

export interface HostTransfer {
  id: string;
  dir: "in" | "out";
  name: string;
  size: number;
  moved: number;
  status: "moving" | "verified" | "failed";
  error?: string;
  sha256?: string;
}

export interface HostSnapshot {
  state: "off" | "connecting" | "ready" | "error";
  error: string | null;
  peerId: string | null;
  /** Key for `/drop` links. Changes with `newSession()`. */
  dropKey: string | null;
  phones: { id: string; device: Device; route: Route | null; share: string | null }[];
  /** Newest first, capped. */
  transfers: HostTransfer[];
}

const OFF: HostSnapshot = { state: "off", error: null, peerId: null, dropKey: null, phones: [], transfers: [] };
const MAX_PHONES = 6;
const MAX_PENDING_AUTH = 4;
/** An interrupted upload can be resumed for this long. */
const PARTIAL_TTL_MS = 15 * 60 * 1000;

interface Share {
  key: string;
  file: File;
}
interface Phone {
  channel: Channel;
  share: string | null;
}

export class P2PHost {
  private snap: HostSnapshot = OFF;
  private listeners = new Set<() => void>();
  private peer: Peer | null = null;
  private generation = 0;
  private fails = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private redial: (() => void) | null = null;
  private pending = new Set<DataConnection>();
  private phones = new Map<DataConnection, Phone>();
  private partials = new Map<string, Incoming>();
  private shares = new Map<string, Share>();

  constructor(private onFile: (file: File, sha256: string) => void) {}

  // ------------------------------------------------------------- store --
  get = () => this.snap;
  getServer = () => OFF;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private set(p: Partial<HostSnapshot>) {
    this.snap = { ...this.snap, ...p };
    this.listeners.forEach((l) => l());
  }
  private setTransfer(id: string, t: Partial<HostTransfer> & Pick<HostTransfer, "dir" | "name" | "size">) {
    const list = this.snap.transfers;
    const old = list.find((x) => x.id === id);
    const next: HostTransfer = { moved: 0, status: "moving", ...old, ...t, id };
    this.set({ transfers: old ? list.map((x) => (x === old ? next : x)) : [next, ...list].slice(0, 12) });
  }

  // --------------------------------------------------------- lifecycle --
  start() {
    if (this.redial) return this.redial(); // "Check again" while we wait for the next automatic try
    if (this.snap.state !== "off" && this.snap.state !== "error") return;
    this.set({
      state: "connecting",
      error: null,
      peerId: this.snap.peerId ?? randomHex(),
      dropKey: this.snap.dropKey ?? randomHex(),
    });
    void this.open();
  }

  /** Drops every phone and leaves the broker. Interrupted transfers are discarded. */
  stop() {
    this.teardown();
    for (const [conn, p] of [...this.phones]) {
      p.channel.close();
      conn.close();
    }
    this.phones.clear();
    this.partials.clear();
    this.shares.clear();
    this.snap = OFF;
    this.listeners.forEach((l) => l());
  }

  /** New `/drop` key: old QR codes and paired uploaders stop working. */
  newSession() {
    for (const [, p] of [...this.phones]) if (!p.share) p.channel.close();
    this.partials.clear();
    this.set({ dropKey: randomHex() });
  }

  get busy() {
    return [...this.phones.values()].some((p) => p.channel.busy);
  }
  get sharing() {
    return this.shares.size > 0;
  }

  /** Offer one file to whoever scans its link. Each share has its own key. */
  share(file: File): { id: string; key: string } {
    const id = randomHex();
    const key = randomHex();
    this.shares.set(id, { key, file });
    return { id, key };
  }
  unshare(id: string) {
    this.shares.delete(id);
    for (const [, p] of [...this.phones]) if (p.share === id) p.channel.close();
    this.set({ transfers: this.snap.transfers.filter((t) => t.id !== id) });
  }

  private teardown() {
    this.generation++;
    clearTimeout(this.retryTimer);
    this.redial = null;
    this.peer?.destroy();
    this.peer = null;
    for (const c of this.pending) c.close();
    this.pending.clear();
  }

  private async open() {
    const gen = ++this.generation;
    const stale = () => gen !== this.generation;
    let peer: Peer;
    try {
      const { Peer } = await import("peerjs");
      if (stale()) return;
      peer = new Peer(this.snap.peerId!, { debug: 0 });
    } catch {
      if (!stale()) this.set({ state: "error", error: new P2PError("broker").message });
      return;
    }
    this.peer = peer;
    peer.on("open", () => {
      if (stale()) return;
      this.fails = 0;
      this.set({ state: "ready", error: null });
    });
    peer.on("connection", (c) => this.greet(c));
    peer.on("call", (c) => c.close());
    peer.on("error", (e) => {
      if (stale()) return;
      const type = (e as { type?: string }).type;
      if (type === "browser-incompatible") this.set({ state: "error", error: new P2PError("unsupported").message });
      // Everything else ends in "disconnected" or "close" below; paired phones stay connected.
    });
    const again = () => {
      // A first-connect failure fires both "disconnected" and "close": count it once.
      if (stale() || this.redial || this.snap.state === "error") return;
      this.fails++;
      this.set({ state: "connecting", error: this.fails > 2 ? new P2PError("broker").message : null });
      this.redial = () => {
        clearTimeout(this.retryTimer);
        this.redial = null;
        if (stale()) return;
        if (peer.destroyed) void this.open();
        else if (peer.disconnected) peer.reconnect(); // keeps phones that are already paired
      };
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(this.redial, Math.min(15000, 800 * 2 ** this.fails));
    };
    peer.on("disconnected", again);
    peer.on("close", again);
  }

  // ------------------------------------------------------------ phones --
  /** A connection exists as soon as someone knows the peer id; it can do nothing before `hello`. */
  private greet(conn: DataConnection) {
    if (conn.serialization !== "raw" || this.pending.size >= MAX_PENDING_AUTH || this.phones.size >= MAX_PHONES) {
      conn.close();
      return;
    }
    this.pending.add(conn);
    const drop = () => {
      clearTimeout(timer);
      this.pending.delete(conn);
      conn.close();
    };
    // ICE may need a while; the key must follow within seconds once the channel is open.
    let timer = setTimeout(drop, 30000);
    conn.on("open", () => {
      clearTimeout(timer);
      timer = setTimeout(drop, AUTH_TIMEOUT_MS);
    });
    conn.on("close", () => {
      clearTimeout(timer);
      this.pending.delete(conn);
    });
    conn.on("error", () => {});
    conn.once("data", (first: unknown) => {
      clearTimeout(timer);
      this.pending.delete(conn);
      const m = typeof first === "string" ? parseControl(first) : null;
      const theirs = fingerprint(conn.peerConnection.remoteDescription?.sdp);
      const ours = fingerprint(conn.peerConnection.localDescription?.sdp);
      const grant = m?.t === "hello" && m.v === PROTOCOL && theirs && ours ? this.grantFor(m.proof, theirs, ours) : null;
      if (!grant || m?.t !== "hello") {
        conn.send(JSON.stringify({ t: "deny" }));
        setTimeout(() => conn.close(), 300); // let "deny" flush; nothing else is ever read
        return;
      }
      this.admit(conn, grant, m.device);
      conn.send(JSON.stringify({ t: "welcome", proof: proofOf(grant.key, "host", theirs!, ours!) }));
    });
  }

  /** Which key does the caller hold? Checks all of them, without early exit. */
  private grantFor(proof: string, theirs: string, ours: string): { key: string; share: string | null } | null {
    let hit: { key: string; share: string | null } | null = null;
    const keys: [string, string | null][] = [...this.shares].map(([id, s]) => [s.key, id]);
    if (this.snap.dropKey) keys.push([this.snap.dropKey, null]);
    for (const [key, share] of keys) if (constantTimeEqual(proofOf(key, "client", theirs, ours), proof)) hit = { key, share };
    return hit;
  }

  private admit(conn: DataConnection, grant: { share: string | null }, device: Device) {
    const id = conn.connectionId;
    const channel = new Channel(conn, {
      accept: (meta) => {
        if (grant.share) throw new P2PError("denied"); // a "get" link can't upload
        const now = Date.now();
        for (const [k, p] of this.partials) if (now - p.touched > PARTIAL_TTL_MS) this.partials.delete(k);
        const old = this.partials.get(meta.id);
        if (old && old.meta.size === meta.size && old.meta.name === meta.name) return old;
        const i = new Incoming(meta);
        this.partials.set(meta.id, i);
        return i;
      },
      progress: (i) => this.setTransfer(i.meta.id, { dir: "in", name: i.meta.name, size: i.meta.size, moved: i.received, status: "moving", error: undefined }),
      file: (i, file, sha256) => {
        this.partials.delete(i.meta.id);
        this.setTransfer(i.meta.id, { dir: "in", name: i.meta.name, size: i.meta.size, moved: i.meta.size, status: "verified", sha256 });
        this.onFile(file, sha256);
      },
      failed: (i, e) => {
        this.partials.delete(i.meta.id);
        if (e.code === "cancelled") this.set({ transfers: this.snap.transfers.filter((t) => t.id !== i.meta.id) });
        else this.setTransfer(i.meta.id, { dir: "in", name: i.meta.name, size: i.meta.size, status: "failed", error: e.message });
      },
      want: (wanted) => void this.serve(channel, grant.share, wanted),
      closed: () => {
        this.phones.delete(conn);
        this.set({ phones: this.snap.phones.filter((p) => p.id !== id) });
      },
    });
    this.phones.set(conn, { channel, share: grant.share });
    this.set({ phones: [...this.snap.phones, { id, device, route: null, share: grant.share }] });
    conn.on("data", (d: unknown) => channel.handle(d));
    conn.on("close", () => channel.close());
    void routeOf(conn).then((route) => this.set({ phones: this.snap.phones.map((p) => (p.id === id ? { ...p, route } : p)) }));
  }

  private async serve(channel: Channel, allowed: string | null, wanted: string) {
    const s = wanted === allowed ? this.shares.get(wanted) : undefined;
    if (!s) return channel.send({ t: "gone", id: wanted });
    const { file } = s;
    const meta = { id: wanted, name: file.name, mime: file.type, size: file.size };
    const row = { dir: "out" as const, name: file.name, size: file.size };
    try {
      await channel.sendFile(new Outgoing(meta, file), (moved) =>
        this.setTransfer(wanted, { ...row, moved, status: "moving", error: undefined }),
      );
      if (this.shares.has(wanted)) this.setTransfer(wanted, { ...row, moved: file.size, status: "verified" });
    } catch (e) {
      const err = asP2PError(e);
      if (err.code === "busy") return; // asked twice on one link: the first answer is running
      // A dead link can time out after the phone has already reconnected and finished.
      const finished = this.snap.transfers.find((t) => t.id === wanted)?.status === "verified";
      if (this.shares.has(wanted) && !finished) this.setTransfer(wanted, { ...row, status: "failed", error: err.message });
    }
  }
}
