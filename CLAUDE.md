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

## Checks before every commit

`npm run typecheck` · `npm run lint` · `npm run build` — all must pass with zero errors.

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

## Layout

- `src/engine/*` — framework-free pipeline: WebGL2 grading (`webglPipeline.ts`,
  `shaders.ts` incl. P3→sRGB gamut pass), DNG LinearRaw decode (`dngRaw.ts` in
  `dng.worker.ts`), codecs/optimizer worker, ffmpeg video, EXIF, SSIM.
- `src/components/studio/*` — UI + external store (`store.ts`, `actions.ts`),
  ingest (`bridgeClient.ts`, `folderWatch.ts`, `DeviceHub.tsx`), auto-save
  (`persistence.ts`, IndexedDB), carousel (`carousel.ts`), mockup, changelog.
- `src/server/bridge.ts` + `src/app/api/bridge/*` — LAN bridge (token,
  chunked upload, SSE, file hand-off). Temp files live in `.kroma/` (gitignored).
- `src/app/drop` — phone upload PWA.
- `chrome-extension/` — MV3 "KROMA // Pro Upload" for instagram.com.

## Conventions

- Motion: spring `{ stiffness: 420, damping: 32 }` (`motion/spring.ts`).
- Engine state lives outside React; selectors passed to `useStudio` must return stable refs.
- Bridge security: phone endpoints need the session token; desktop endpoints
  (`info`, `events`, `file`) require a loopback peer + sane Host header (DNS-rebinding guard).
