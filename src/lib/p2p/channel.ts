/**
 * File transfer over one authenticated DataChannel. Symmetric: either side can offer.
 *
 *   sender → offer            receiver → accept{offset} | reject
 *   sender → bytes…           receiver → ack{received} (flow control + honest progress)
 *   sender → end{sha256}      receiver → done | retry (hash mismatch: everything discarded)
 *
 * Both ends hash incrementally. Transfer state outlives the connection, so a dropped link
 * resumes at the receiver's offset and the final hash still covers the whole file.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { DataConnection } from "peerjs";
import {
  ACK_BYTES,
  ALLOWED_EXT,
  BUFFER_HIGH,
  BUFFER_LOW,
  FRAME_BYTES,
  MAX_FILE_BYTES,
  MAX_HASH_RETRIES,
  P2PError,
  PART_BYTES,
  READ_BYTES,
  WINDOW_BYTES,
  constantTimeEqual,
  parseControl,
  type Control,
} from "./protocol";

export interface FileMeta {
  id: string;
  name: string;
  mime: string;
  size: number;
}

/** A file being sent. Keep the instance across reconnects: it remembers the running hash. */
export class Outgoing {
  hash = sha256.create();
  hashed = 0;
  retries = 0;
  constructor(
    readonly meta: FileMeta,
    readonly blob: Blob,
  ) {}
  restart() {
    this.hash = sha256.create();
    this.hashed = 0;
  }
}

/** A file being received. Keep the instance across reconnects to resume. */
export class Incoming {
  private parts: Blob[] = [];
  private tail: ArrayBuffer[] = [];
  private tailBytes = 0;
  private hash = sha256.create();
  received = 0;
  retries = 0;
  touched = Date.now();
  constructor(readonly meta: FileMeta) {}

  push(frame: ArrayBuffer) {
    if (this.received + frame.byteLength > this.meta.size) throw new P2PError("protocol");
    this.hash.update(new Uint8Array(frame));
    this.tail.push(frame);
    this.tailBytes += frame.byteLength;
    this.received += frame.byteLength;
    this.touched = Date.now();
    if (this.tailBytes >= PART_BYTES) this.fold();
  }
  private fold() {
    if (!this.tailBytes) return;
    this.parts.push(new Blob(this.tail));
    this.tail = [];
    this.tailBytes = 0;
  }
  /** The verified file, or null when size or hash don't match. */
  finish(expected: string): { file: File; sha256: string } | null {
    const actual = bytesToHex(this.hash.digest());
    if (this.received !== this.meta.size || !constantTimeEqual(actual, expected)) return null;
    this.fold();
    const file = new File(this.parts, this.meta.name, { type: this.meta.mime, lastModified: Date.now() });
    this.parts = [];
    return { file, sha256: actual };
  }
  restart() {
    this.parts = [];
    this.tail = [];
    this.tailBytes = 0;
    this.received = 0;
    this.hash = sha256.create();
  }
}

export const checkMeta = (m: FileMeta): P2PError | null =>
  !ALLOWED_EXT.test(m.name) ? new P2PError("type") : !(m.size > 0) || m.size > MAX_FILE_BYTES ? new P2PError("size") : null;

export interface ChannelHooks {
  /** Decide about an offer: return the (new or resumed) transfer, or throw a P2PError to refuse. */
  accept(meta: FileMeta): Incoming;
  progress(i: Incoming): void;
  /** Verified. Runs before the sender is told "done". */
  file(i: Incoming, file: File, sha256: string): void;
  /** The transfer ended without a file. */
  failed(i: Incoming, e: P2PError): void;
  want?(id: string): void;
  gone?(id: string): void;
  closed(e: P2PError): void;
}

interface Active {
  out: Outgoing;
  acked: number;
  progress: (acked: number) => void;
  /** Wakes the send loop: accept / ack / done / retry / reject / cancel / closed. */
  wake: () => void;
  event: Extract<Control, { t: "accept" | "done" | "retry" | "reject" | "cancel" }> | null;
}

export class Channel {
  private incoming: Incoming | null = null;
  private lastAck = 0;
  private active: Active | null = null;
  private error: P2PError | null = null;

  constructor(
    private conn: DataConnection,
    private hooks: ChannelHooks,
  ) {
    conn.dataChannel.bufferedAmountLowThreshold = BUFFER_LOW;
  }

  get busy() {
    return !!this.active || !!this.incoming;
  }

  send(m: Control) {
    if (!this.error) this.conn.send(JSON.stringify(m));
  }

  /** Feed every message that arrives after the handshake. */
  handle(data: unknown) {
    if (this.error) return;
    try {
      if (typeof data === "string") this.control(data);
      else if (data instanceof ArrayBuffer) this.bytes(data);
      else throw new P2PError("protocol");
    } catch (e) {
      this.close(e instanceof P2PError ? e : new P2PError("protocol"));
    }
  }

  close(e: P2PError = new P2PError("lost")) {
    if (this.error) return;
    this.error = e;
    this.incoming = null;
    this.active?.wake();
    this.conn.close();
    this.hooks.closed(e);
  }

  /** Stop receiving `id` and tell the sender. */
  cancelIncoming(id: string) {
    if (this.incoming?.meta.id !== id) return;
    const i = this.incoming;
    this.incoming = null;
    this.send({ t: "cancel", id });
    this.hooks.failed(i, new P2PError("cancelled"));
  }

  private bytes(frame: ArrayBuffer) {
    const i = this.incoming;
    if (!i) return; // in flight when we cancelled
    i.push(frame);
    if (i.received - this.lastAck >= ACK_BYTES || i.received === i.meta.size) {
      this.lastAck = i.received;
      this.send({ t: "ack", id: i.meta.id, received: i.received });
      this.hooks.progress(i);
    }
  }

  private control(raw: string) {
    const m = parseControl(raw);
    if (!m) throw new P2PError("protocol");
    switch (m.t) {
      case "want":
        return this.hooks.want?.(m.id);
      case "gone":
        return this.hooks.gone?.(m.id);
      case "offer": {
        if (this.incoming) return this.send({ t: "reject", id: m.id, code: "busy" });
        const meta = { id: m.id, name: m.name, mime: m.mime, size: m.size };
        try {
          const bad = checkMeta(meta);
          if (bad) throw bad;
          this.incoming = this.hooks.accept(meta);
        } catch (e) {
          const code = e instanceof P2PError && (e.code === "type" || e.code === "size") ? e.code : "busy";
          return this.send({ t: "reject", id: m.id, code });
        }
        this.lastAck = this.incoming.received;
        this.hooks.progress(this.incoming);
        return this.send({ t: "accept", id: m.id, offset: this.incoming.received });
      }
      case "end": {
        const i = this.incoming;
        if (i?.meta.id !== m.id) return;
        this.incoming = null;
        const ok = i.finish(m.sha256);
        if (ok) {
          this.hooks.file(i, ok.file, ok.sha256);
          return this.send({ t: "done", id: m.id });
        }
        if (++i.retries >= MAX_HASH_RETRIES) {
          this.send({ t: "reject", id: m.id, code: "hash" });
          return this.hooks.failed(i, new P2PError("hash"));
        }
        i.restart();
        return this.send({ t: "retry", id: m.id });
      }
      case "cancel": {
        if (this.incoming?.meta.id === m.id) {
          const i = this.incoming;
          this.incoming = null;
          return this.hooks.failed(i, new P2PError("cancelled"));
        }
        return this.signal(m);
      }
      case "ack":
        if (this.active?.out.meta.id === m.id) {
          this.active.acked = Math.min(m.received, this.active.out.meta.size);
          this.active.progress(this.active.acked);
          this.active.wake();
        }
        return;
      case "accept":
      case "done":
      case "retry":
      case "reject":
        return this.signal(m);
      default:
        throw new P2PError("protocol"); // hello / welcome / deny after the handshake
    }
  }

  private signal(m: NonNullable<Active["event"]>) {
    if (this.active?.out.meta.id !== m.id) return;
    this.active.event = m;
    this.active.wake();
  }

  // ------------------------------------------------------------- sending --
  /** Resolves once the receiver has verified the hash. One outgoing transfer at a time. */
  async sendFile(out: Outgoing, progress: (acked: number) => void, abort?: AbortSignal): Promise<void> {
    if (this.error) throw this.error;
    if (this.active) throw new P2PError("busy");
    const a: Active = { out, acked: 0, progress, wake: () => {}, event: null };
    this.active = a;
    const onAbort = () => a.wake();
    abort?.addEventListener("abort", onAbort);

    /** Throws on anything that ends the transfer. */
    const check = () => {
      if (this.error) throw this.error;
      if (abort?.aborted) {
        this.send({ t: "cancel", id: out.meta.id });
        throw new P2PError("cancelled");
      }
      if (a.event?.t === "reject") throw new P2PError(a.event.code);
      if (a.event?.t === "cancel") throw new P2PError("cancelled");
    };
    const until = async (ready: () => boolean) => {
      for (;;) {
        check();
        if (ready()) return;
        await new Promise<void>((r) => (a.wake = r));
      }
    };

    try {
      for (;;) {
        a.event = null;
        this.send({ t: "offer", ...out.meta });
        await until(() => a.event?.t === "accept");
        const offset = (a.event as unknown as { offset: number }).offset;
        if (offset > out.meta.size) throw new P2PError("protocol");
        a.event = null;
        a.acked = offset;
        progress(offset);
        await this.pumpBytes(out, offset, a, until);
        this.send({ t: "end", id: out.meta.id, sha256: bytesToHex(out.hash.clone().digest()) });
        await until(() => a.event?.t === "done" || a.event?.t === "retry");
        if ((a.event as Active["event"])?.t === "done") return;
        out.restart();
      }
    } finally {
      abort?.removeEventListener("abort", onAbort);
      this.active = null;
    }
  }

  private async pumpBytes(out: Outgoing, offset: number, a: Active, until: (f: () => boolean) => Promise<void>) {
    const { size } = out.meta;
    const dc = this.conn.dataChannel;
    const frame = Math.min(FRAME_BYTES, this.conn.peerConnection.sctp?.maxMessageSize || FRAME_BYTES);
    const low = () => a.wake();
    dc.addEventListener("bufferedamountlow", low);
    try {
      // After a reload the receiver may be ahead of our hash: catch up from disk first.
      for (let at = Math.min(out.hashed, offset); at < size; ) {
        const start = at;
        const end = Math.min(size, start + READ_BYTES, at < offset ? offset : size);
        let bytes: Uint8Array<ArrayBuffer>;
        try {
          bytes = new Uint8Array(await out.blob.slice(start, end).arrayBuffer());
        } catch {
          throw new P2PError("read");
        }
        if (bytes.byteLength !== end - start) throw new P2PError("read");
        if (end > out.hashed) {
          out.hash.update(bytes.subarray(Math.max(0, out.hashed - start)));
          out.hashed = end;
        }
        if (start >= offset) {
          for (let o = 0; o < bytes.byteLength; o += frame) {
            await until(() => dc.bufferedAmount < BUFFER_HIGH && start + o - a.acked < WINDOW_BYTES);
            this.conn.send(bytes.subarray(o, Math.min(bytes.byteLength, o + frame)));
          }
        }
        at = end;
      }
    } finally {
      dc.removeEventListener("bufferedamountlow", low);
    }
  }
}
