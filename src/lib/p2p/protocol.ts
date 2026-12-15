/**
 * KROMA P2P: wire protocol shared by the studio (host) and the phone pages (client).
 *
 * Transport: one ordered, reliable WebRTC DataChannel per phone, opened through PeerJS
 * with `serialization: "raw"`. Control messages are JSON strings, file bytes are bare
 * ArrayBuffers (the channel is ordered, so a frame always belongs to the transfer that
 * was accepted last).
 *
 * Who sees what (peerjs 1.5.5 defaults, `util.defaultConfig`):
 *  - Broker 0.peerjs.com: peer ids, SDP and ICE candidates (IP addresses). Never file bytes.
 *  - stun:stun.l.google.com:19302: the public IP of each side.
 *  - turn:{eu,us}-0.turn.peerjs.com:3478: used only when ICE finds no direct route. It then
 *    forwards DTLS ciphertext; the keys exist only on the two devices.
 *
 * Authentication: the QR link carries a 128-bit key in the URL fragment, which browsers never
 * send to any server. The key itself is never sent over the channel either: each side proves
 * it knows the key with an HMAC over both DTLS certificate fingerprints. A broker that tampers
 * with the handshake to sit in the middle has other fingerprints and fails the check.
 */
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

export const PROTOCOL = 1;

/** Interoperable SCTP message size; lowered further if the peer announces less. */
export const FRAME_BYTES = 64 * 1024;
/** Blob slice read + hashed at once. */
export const READ_BYTES = 1024 * 1024;
/** Pause when this much sits in the local DataChannel buffer, continue below LOW. */
export const BUFFER_HIGH = 4 * 1024 * 1024;
export const BUFFER_LOW = 1024 * 1024;
/** Pause when the receiver is this far behind (it acknowledges every ACK_BYTES). */
export const WINDOW_BYTES = 16 * 1024 * 1024;
export const ACK_BYTES = 1024 * 1024;
/** Received frames are folded into a Blob at this size, so big files leave the JS heap. */
export const PART_BYTES = 8 * 1024 * 1024;

/** Same cap as the studio's importer (`MAX_FILE_BYTES` in actions.ts). */
export const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_CONTROL_CHARS = 4096;
export const AUTH_TIMEOUT_MS = 5000;
export const MAX_HASH_RETRIES = 2;

/** Keep in sync with src/server/bridge.ts. */
export const ALLOWED_EXT = /\.(jpe?g|png|heic|heif|dng|webp|avif|tiff?|mov|mp4|m4v)$/i;

export const HEX_ID = /^[a-f0-9]{32}$/;
export const DEVICES = ["iPhone", "iPad", "Android", "Browser"] as const;
export type Device = (typeof DEVICES)[number];

export type Control =
  | { t: "hello"; v: number; proof: string; device: Device }
  | { t: "welcome"; proof: string }
  | { t: "deny" }
  | { t: "want"; id: string }
  | { t: "gone"; id: string }
  | { t: "offer"; id: string; name: string; mime: string; size: number }
  | { t: "accept"; id: string; offset: number }
  | { t: "reject"; id: string; code: "type" | "size" | "busy" | "hash" }
  | { t: "ack"; id: string; received: number }
  | { t: "end"; id: string; sha256: string }
  | { t: "done"; id: string }
  | { t: "retry"; id: string }
  | { t: "cancel"; id: string };

// --------------------------------------------------------------- errors --
export type P2PErrorCode =
  | "unsupported"
  | "broker"
  | "peer-unavailable"
  | "nat"
  | "denied"
  | "lost"
  | "hash"
  | "type"
  | "size"
  | "busy"
  | "gone"
  | "read"
  | "protocol"
  | "cancelled";

const TEXT: Record<P2PErrorCode, string> = {
  unsupported: "This browser doesn't support WebRTC data channels.",
  broker: "Can't reach the pairing service (0.peerjs.com). Check the internet connection and try again.",
  "peer-unavailable": "The studio tab isn't online. Keep it open on the computer, then scan its current QR code.",
  nat: "No route between the two networks (strict NAT or firewall). Put both devices on the same Wi-Fi, or turn off the VPN.",
  denied: "This link is no longer valid. Scan the current QR code in the studio.",
  lost: "Connection lost. Keep both screens open and try again.",
  hash: "The file arrived damaged twice (SHA-256 mismatch) and was discarded. Try again.",
  type: "File type not allowed",
  size: "Larger than the 2 GB in-browser limit",
  busy: "The studio is busy with another transfer. Try again in a moment.",
  gone: "This file is no longer shared. Open “Send to iPhone” in the studio again.",
  read: "The phone couldn't read this file. Pick it again.",
  protocol: "Unexpected data from the other device. Reload both pages.",
  cancelled: "Cancelled",
};

export class P2PError extends Error {
  constructor(
    public code: P2PErrorCode,
    message = TEXT[code],
  ) {
    super(message);
    this.name = "P2PError";
  }
}

export const asP2PError = (e: unknown): P2PError =>
  e instanceof P2PError ? e : new P2PError("protocol", e instanceof Error ? e.message : undefined);

// ------------------------------------------------------------- helpers --
export function randomHex(bytes = 16): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return bytesToHex(b);
}

/** Length is public (always 64 hex chars); the content comparison never exits early. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function proofOf(key: string, role: "client" | "host", clientPrint: string, hostPrint: string): string {
  return bytesToHex(hmac(sha256, utf8ToBytes(key), utf8ToBytes(`kroma-p2p/${PROTOCOL}|${role}|${clientPrint}|${hostPrint}`)));
}

/** The DTLS certificate fingerprint announced in an SDP blob. */
export function fingerprint(sdp: string | undefined): string | null {
  return sdp?.match(/^a=fingerprint:sha-256 ([0-9a-f:]{95})\s*$/im)?.[1].toLowerCase() ?? null;
}

/** Same rules as `sanitizeName` in src/server/bridge.ts. */
export function sanitizeName(raw: string): string {
  const name = (raw.replace(/\\/g, "/").split("/").pop() ?? "").replace(/[\x00-\x1f<>:"|?*]/g, "_").trim();
  return name.slice(-180) || "upload.bin";
}

const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const int = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** Parse one untrusted control message. Null = malformed (the caller drops the connection). */
export function parseControl(raw: string): Control | null {
  if (raw.length > MAX_CONTROL_CHARS) return null;
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== "object") return null;
  if (m.t === "hello")
    return int(m.v) && str(m.proof, 64)
      ? { t: "hello", v: m.v, proof: m.proof, device: DEVICES.find((d) => d === m.device) ?? "Browser" }
      : null;
  if (m.t === "welcome") return str(m.proof, 64) ? { t: "welcome", proof: m.proof } : null;
  if (m.t === "deny") return { t: "deny" };
  const id = m.id;
  if (typeof id !== "string" || !HEX_ID.test(id)) return null;
  switch (m.t) {
    case "want":
    case "gone":
    case "done":
    case "retry":
    case "cancel":
      return { t: m.t, id };
    case "offer":
      if (!str(m.name, 400) || !int(m.size)) return null;
      return {
        t: "offer",
        id,
        name: sanitizeName(m.name),
        mime: typeof m.mime === "string" && /^[\w.+-]{1,50}\/[\w.+-]{1,50}$/.test(m.mime) ? m.mime : "application/octet-stream",
        size: m.size,
      };
    case "accept":
      return int(m.offset) ? { t: "accept", id, offset: m.offset } : null;
    case "ack":
      return int(m.received) ? { t: "ack", id, received: m.received } : null;
    case "end":
      return str(m.sha256, 64) ? { t: "end", id, sha256: m.sha256 } : null;
    case "reject":
      return { t: "reject", id, code: m.code === "type" || m.code === "size" || m.code === "hash" ? m.code : "busy" };
    default:
      return null;
  }
}

/** `#p=…&k=…[&f=…]`. Null when the fragment isn't a P2P link. */
export function parseLink(hash: string): { peerId: string; key: string; share: string | null } | null {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const peerId = q.get("p") ?? "";
  const key = q.get("k") ?? "";
  const share = q.get("f");
  if (!HEX_ID.test(peerId) || !HEX_ID.test(key) || (share !== null && !HEX_ID.test(share))) return null;
  return { peerId, key, share };
}

export function deviceName(ua = typeof navigator === "undefined" ? "" : navigator.userAgent): Device {
  return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : "Browser";
}
