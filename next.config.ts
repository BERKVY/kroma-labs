import type { NextConfig } from "next";
import pkg from "./package.json";

/**
 * Two build flavours from one codebase:
 *   default              Node server (server.mjs): LAN bridge API routes, loopback guards.
 *   STATIC_EXPORT=true   plain files in /out for GitHub Pages. API routes are left
 *                        out (pageExtensions skips `route.ts`); pairing uses WebRTC.
 * BASE_PATH overrides the Pages sub-path (default /kroma-labs, "" = domain root).
 */
const isStatic = process.env.STATIC_EXPORT === "true";
const basePath = isStatic ? (process.env.BASE_PATH ?? "/kroma-labs") : "";

const shared: NextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION: pkg.version,
    NEXT_PUBLIC_BASE_PATH: basePath,
    NEXT_PUBLIC_STATIC_EXPORT: isStatic ? "true" : "",
  },
};

const nextConfig: NextConfig = isStatic
  ? {
      ...shared,
      output: "export",
      basePath,
      trailingSlash: true,
      images: { unoptimized: true },
      // Two entries on purpose: with one, next-app-loader builds broken paths.
      pageExtensions: ["tsx", "jsx"],
    }
  : {
      ...shared,
      // The desktop launcher and the tests build next to a running `npm run dev`.
      distDir: process.env.KROMA_DIST_DIR || ".next",
      // Next writes the distDir into tsconfig "include"; keep the main one clean.
      typescript: { tsconfigPath: process.env.KROMA_DIST_DIR ? "tsconfig.app.json" : "tsconfig.json" },
      // Cross-origin isolation → SharedArrayBuffer → multi-threaded ffmpeg.wasm
      // (10-bit HEVC needs it). GitHub Pages can't set headers: see public/coi-sw.js.
      async headers() {
        return [
          {
            source: "/:path*",
            headers: [
              { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
              { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
            ],
          },
        ];
      },
    };

export default nextConfig;
