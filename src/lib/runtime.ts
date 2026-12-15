/**
 * Where is this build running? One place for the static-export / base-path
 * differences so nothing else hard-codes "/…" URLs.
 */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** True in the GitHub Pages build: no server, no /api routes. */
export const IS_STATIC = process.env.NEXT_PUBLIC_STATIC_EXPORT === "true";

/** The 24/7 static build. Phones need it for P2P links (HTTPS → Web Share, crypto.subtle). */
export const PAGES_URL = (process.env.NEXT_PUBLIC_PAGES_URL || "https://berkvy.github.io/kroma-labs").replace(/\/+$/, "");

/** Root-relative URL of a file in /public, base path included. */
export const asset = (path: string) => `${BASE_PATH}${path.startsWith("/") ? path : `/${path}`}`;

/** Absolute base for links opened on another device over WebRTC P2P. */
export const p2pBase = () => (IS_STATIC && typeof window !== "undefined" ? `${window.location.origin}${BASE_PATH}` : PAGES_URL);
