/** Phone side of the P2P link: used by /drop (upload) and /get (download). */
import type { DataConnection, Peer } from "peerjs";
import { Channel, Incoming, Outgoing, type FileMeta } from "./channel";
import { P2PError, PROTOCOL, constantTimeEqual, deviceName, fingerprint, parseControl, proofOf, randomHex } from "./protocol";
import { routeOf, type Route } from "./route";

export interface ClientSnapshot {
  state: "connecting" | "online" | "lost" | "failed";
  error: P2PError | null;
  route: Route | null;
}

const OPEN_TIMEOUT_MS = 25000;
const MAX_RECONNECTS = 5;

/** Errors a retry can't fix. */
const FATAL = new Set(["denied", "unsupported"]);

interface Download {
  id: string;
  incoming: Incoming | null;
  progress: (meta: FileMeta, received: number) => void;
  done: (r: { file: File; sha256: string }) => void;
  fail: (e: P2PError) => void;
}

export class P2PClient {
  private snap: ClientSnapshot = { state: "connecting", error: null, route: null };
  private listeners = new Set<() => void>();
  private peer: Peer | null = null;
  private channel: Channel | null = null;
  private connecting: Promise<Channel> | null = null;
  private download: Download | null = null;
  private closed = false;

  constructor(
    private peerId: string,
    private key: string,
  ) {}

  get = () => this.snap;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private set(p: Partial<ClientSnapshot>) {
    this.snap = { ...this.snap, ...p };
    this.listeners.forEach((l) => l());
  }

  /** Resolves when the link is authenticated in both directions. Safe to call repeatedly. */
  connect(): Promise<Channel> {
    if (this.channel) return Promise.resolve(this.channel);
    this.connecting ??= this.open().finally(() => (this.connecting = null));
    return this.connecting;
  }

  close() {
    this.closed = true;
    this.channel?.close(new P2PError("cancelled"));
    this.peer?.destroy();
    this.peer = null;
  }

  private async open(): Promise<Channel> {
    this.set({ state: "connecting", error: null });
    try {
      const channel = await this.dial();
      if (this.closed) throw new P2PError("cancelled");
      this.channel = channel;
      this.set({ state: "online", error: null });
      return channel;
    } catch (e) {
      const err = e instanceof P2PError ? e : new P2PError("broker");
      this.peer?.destroy();
      this.peer = null;
      this.set({ state: "failed", error: err });
      throw err;
    }
  }

  private async dial(): Promise<Channel> {
    if (typeof RTCPeerConnection === "undefined") throw new P2PError("unsupported");
    const { Peer } = await import("peerjs").catch(() => {
      throw new P2PError("broker");
    });
    this.peer?.destroy();
    const peer = new Peer(randomHex(), { debug: 0 });
    this.peer = peer;

    return new Promise<Channel>((resolve, reject) => {
      let brokered = false;
      const timer = setTimeout(() => fail(new P2PError(brokered ? "nat" : "broker")), OPEN_TIMEOUT_MS);
      let settled = false;
      const fail = (e: P2PError) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(e);
      };
      peer.on("error", (e) => {
        const type = (e as { type?: string }).type;
        fail(new P2PError(type === "peer-unavailable" ? "peer-unavailable" : type === "browser-incompatible" ? "unsupported" : "broker"));
      });
      peer.on("open", () => {
        if (settled || brokered) return;
        brokered = true;
        const conn = peer.connect(this.peerId, { reliable: true, serialization: "raw" });
        if (!conn) return fail(new P2PError("broker"));
        conn.on("error", (e) => {
          const type = (e as { type?: string }).type;
          if (type === "negotiation-failed") fail(new P2PError("nat"));
        });
        conn.on("close", () => fail(new P2PError("lost")));
        let prints: [string, string] | null = null;
        conn.on("open", () => {
          const ours = fingerprint(conn.peerConnection.localDescription?.sdp);
          const theirs = fingerprint(conn.peerConnection.remoteDescription?.sdp);
          if (!ours || !theirs) return fail(new P2PError("protocol"));
          prints = [ours, theirs];
          conn.send(JSON.stringify({ t: "hello", v: PROTOCOL, proof: proofOf(this.key, "client", ours, theirs), device: deviceName() }));
        });
        conn.once("data", (first: unknown) => {
          const m = typeof first === "string" ? parseControl(first) : null;
          if (m?.t !== "welcome" || !prints || !constantTimeEqual(m.proof, proofOf(this.key, "host", ...prints))) {
            fail(new P2PError("denied"));
            return conn.close();
          }
          if (settled) return conn.close();
          settled = true;
          clearTimeout(timer);
          resolve(this.attach(conn));
        });
      });
    });
  }

  private attach(conn: DataConnection): Channel {
    const channel: Channel = new Channel(conn, {
      accept: (meta) => {
        const d = this.download;
        if (d?.id !== meta.id) throw new P2PError("busy"); // never asked for it
        if (!d.incoming || d.incoming.meta.size !== meta.size) d.incoming = new Incoming(meta);
        return d.incoming;
      },
      progress: (i) => this.download?.progress(i.meta, i.received),
      file: (_i, file, sha256) => this.download?.done({ file, sha256 }),
      failed: (_i, e) => this.download?.fail(e),
      gone: (id) => {
        if (this.download?.id === id) this.download.fail(new P2PError("gone"));
      },
      closed: (e) => {
        if (this.channel === channel) this.channel = null;
        if (!this.closed) this.set({ state: "lost", error: e, route: null });
        this.download?.fail(e);
      },
    });
    conn.on("data", (d: unknown) => channel.handle(d));
    conn.on("close", () => channel.close());
    void routeOf(conn).then((route) => this.channel === channel && this.set({ route }));
    return channel;
  }

  /** Run `job` on a live channel; reconnect and resume when the link drops. */
  private async resilient<T>(job: (c: Channel) => Promise<T>, abort?: AbortSignal): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await job(await this.connect());
      } catch (e) {
        const err = e instanceof P2PError ? e : new P2PError("protocol");
        const transient = err.code === "lost" || (attempt > 0 && ["broker", "nat", "peer-unavailable"].includes(err.code));
        if (!transient || FATAL.has(err.code) || this.closed || abort?.aborted || attempt >= MAX_RECONNECTS) throw err;
        await new Promise((r) => setTimeout(r, Math.min(8000, 700 * 2 ** attempt)));
      }
    }
  }

  /** Resolves after the studio has verified the SHA-256. */
  sendFile(out: Outgoing, progress: (acked: number) => void, abort?: AbortSignal): Promise<void> {
    return this.resilient((c) => c.sendFile(out, progress, abort), abort);
  }

  async fetchFile(id: string, progress: Download["progress"]): Promise<{ file: File; sha256: string }> {
    const d: Download = { id, incoming: null, progress, done: () => {}, fail: () => {} };
    this.download = d;
    try {
      return await this.resilient(
        (c) =>
          new Promise((resolve, reject) => {
            d.done = resolve;
            d.fail = reject;
            c.send({ t: "want", id });
          }),
      );
    } finally {
      if (this.download === d) this.download = null;
    }
  }
}
