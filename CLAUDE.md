# KROMA // LABS — working notes for Claude

Local-first colour grading, anti-compression export and social delivery
workstation. Next.js 15 (App Router, webpack) · React 19 · Tailwind v4 ·
shadcn/ui (radix) · WebGL2 · ffmpeg.wasm · jsquash.

## Run

- `npm run dev` — custom server (`server.mjs`) on `0.0.0.0:3000` with HMR.
  Needed for the Wi-Fi bridge: it stamps each request with the real socket
  peer (`x-kroma-remote`) so token/file endpoints stay loopback-only.
- `npm run build && npm start` — production through the same server.
- `npm run dev:next` — plain `next dev` (bridge endpoints answer 503).
- `STATIC_EXPORT=true npm run build` — GitHub Pages flavour in `/out`: no API routes
  (`pageExtensions` skips `route.ts`), base path `/kroma-labs`. Never hard-code "/…" asset URLs;
  use `asset()` / `IS_STATIC` from `src/lib/runtime.ts`.
- `Start-KROMA.bat` / `.vbs` → `scripts/launch.mjs` (own build dir `.next-app`, `KROMA_DIST_DIR`).

## Checks before every commit

`npm run typecheck` · `npm run lint` · `npm run build` — all must pass with zero errors,
and so must the static build. `npm test` runs the engine unit tests, `npm run test:e2e` the
Chrome suite (installed Google Chrome through playwright-core).

## Versioning & release discipline (SemVer + Keep a Changelog)

Every feature batch ends with a release. Never hand-edit the version.

1. While working, add concise bullets under `## [Unreleased]` in `CHANGELOG.md`,
   grouped as `### Added` / `### Fixed` / `### Changed` (EN — TR is fine).
2. Run the checks above.
3. `npm run release -- <patch|minor|major> --message "<type>: <summary> (vX.Y.Z)"`
   - bumps `package.json` + `package-lock.json`
   - moves Unreleased → `## [X.Y.Z] - YYYY-MM-DD`
   - `git add -A`, one commit, annotated tag `vX.Y.Z`
   - add `--push` to push branch + tag to `origin` (GitHub: BERKVY/kroma-labs, private)
   - `--dry-run` previews; `--trailer "Co-Authored-By: …"` appends a trailer
4. patch = fixes only · minor = new features, backwards compatible · major = breaking.

The studio header shows `vX.Y.Z` (from `package.json` via `NEXT_PUBLIC_APP_VERSION`);
clicking it opens the changelog modal, which renders `CHANGELOG.md` at build time.

## Creator tools cadence — 🧪 KROMA LABS (every release)

Every release (minor or major) must also brainstorm and ship **2–3 new everyday
creator tools** behind a `WIP` tag:

1. Mine real complaints first (r/Instagram, r/TikTok, r/Lightroom, r/iPhoneography,
   creator forums): washed-out HDR/P3 uploads, noisy night shots, crooked or cropped
   compositions, tedious per-platform edits… Put the complaint in the feature's `pain`.
2. Register each tool in `src/config/featureFlags.ts` (`stage: "wip"`,
   `defaultEnabled: false`, `since: "<version>"`) and gate its params via
   `LAB_PARAM_KEYS` (`src/engine/params.ts`) so a disabled tool is an exact no-op in
   preview *and* export (`gateParams`).
3. Lifecycle: `wip` (cyan) → `beta` (amber) → `core` (no tag). Users can "Promote to
   Core" locally (localStorage `kroma.labs.v1`); shipping a promotion = change `stage`.
4. Every Labs tool needs an E2E check (enable → effect visible → disable → neutral).

## Layout

- `src/engine/*` — framework-free pipeline: WebGL2 grading (`webglPipeline.ts`,
  `shaders.ts` incl. P3→sRGB gamut pass), DNG LinearRaw decode (`dngRaw.ts` in
  `dng.worker.ts`), codecs/optimizer worker, ffmpeg video, EXIF, SSIM.
- `src/config/featureFlags.ts` — Labs feature registry (stage, defaults, pain point).
- `src/engine/deliveryProfiles.ts` — HandBrake-style per-platform profiles (Sweet Spot /
  Max Ceiling), photo + ffmpeg video plans, IG 4K advisory.
- `src/engine/fallback2d.ts` — 2D canvas renderer used while WebGL is lost/blocked.
- `src/components/studio/*` — UI + external store (`store.ts`, `actions.ts`),
  ingest (`bridgeClient.ts`, `folderWatch.ts`, `DeviceHub.tsx`), auto-save
  (`persistence.ts`, IndexedDB), carousel (`carousel.ts`), mockup, changelog.
- `src/server/bridge.ts` + `src/app/api/bridge/*` — LAN bridge (token,
  chunked upload, SSE, file hand-off). Temp files live in `.kroma/` (gitignored).
- `src/app/drop` — phone upload PWA; `src/app/get` — phone side of "Send to iPhone (QR)".
- `src/lib/p2p/*` — WebRTC transfer (PeerJS signalling), used when LAN isn't reachable.
- `chrome-extension/` — MV3 "KROMA // Pro Upload" for instagram.com.

## Conventions

- Motion: spring `{ stiffness: 420, damping: 32 }` (`motion/spring.ts`).
- Engine state lives outside React; selectors passed to `useStudio` must return stable refs.
- GPU robustness: every GL object is created in `GradingEngine.init()` (re-run on
  `webglcontextrestored`); `setSource()` verifies the upload and returns false on failure;
  never call `WEBGL_lose_context.loseContext()` on a canvas React may re-use.
- Dev-only test handle: `window.__kroma = { store, getEngine }` (stripped in production).
- ffmpeg.wasm: libx265 stalls in the single-threaded core and deadlocks in the multi-threaded one
  if more than 32 threads are requested. Always go through `threadBudget()` (`ffmpegCore.ts`).
  `scripts/copy-ffmpeg-core.mjs` patches the MT core's heap from 1 GB to 2 GB (4K 10-bit needs it).
- The wizard and the export must share `videoPlanFor()`; never describe an encode it won't run.
- P2P: no contact with the PeerJS broker before the user picks P2P. Secrets live in the URL fragment.
- Bridge security: phone endpoints need the session token; desktop endpoints
  (`info`, `events`, `file`) require a loopback peer + sane Host header (DNS-rebinding guard).
