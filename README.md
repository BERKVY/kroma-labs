# KROMA // LABS

![version](https://img.shields.io/badge/version-1.1.0-F59E0B)

A local-first color grading, anti-compression and social delivery workstation. Decoding,
grading, encoding and video transcoding all run in the browser. There are no paid APIs and
no uploads.

## Quick start

```bash
npm install        # also copies the ffmpeg.wasm core into public/ffmpeg (postinstall)
npm run dev        # http://localhost:3000 — also reachable on your LAN for the iPhone bridge
```

Production:

```bash
npm run build && npm start
```

Both run through `server.mjs`, which binds to `0.0.0.0` and prints the LAN URLs.
On first run, Windows may ask whether Node.js may accept connections on private
networks. Allow it, or the phone can't reach the PC. `npm run dev:next` runs plain
`next dev` without the Wi-Fi bridge.

## Import channels (Device & Media Hub)

| Channel | How |
| --- | --- |
| **iPhone → PC over Wi-Fi** | Open the Device Hub and scan the QR code with the iPhone camera. The `/drop` page sends originals (ProRAW DNG, HEIC, 4K MOV) in 4 MB chunks over your LAN. Files appear in the filmstrip through Server-Sent Events. A session token protects uploads, and only this PC can read them back. **New session** invalidates old QR codes. |
| **USB-C drive / folder watcher** | *Watch folder* (Chrome/Edge, File System Access API) scans an SD card, a camera in USB storage mode, or an import folder, then polls it for new files every 3 s. An iPhone on a Windows cable mounts as MTP, which browsers can't open: use Wi-Fi, or watch the folder Windows Photos imports into. |
| **Drag, drop & paste** | Drop files or whole folders anywhere, or paste screenshots with Ctrl/⌘+V. |

## Releasing

```bash
# add bullets under "## [Unreleased]" in CHANGELOG.md, then:
npm run release -- minor --message "feat: … (v1.2.0)" [--push]
```

Bumps `package.json`, moves the changelog section, commits and tags `vX.Y.Z`.
See `CLAUDE.md` for details.

Checks:

```bash
npm run typecheck  # tsc --noEmit
npm run lint
```

Requires a WebGL2 browser: Chrome, Edge, Firefox, or Safari 15+.

## What's inside

| Area | Where |
| --- | --- |
| WebGL2 grading pipeline (exposure → WB → tone regions → contrast → 8-band HSL → vibrance/sat → RGB+Luma curves → 3D LUT → vignette/grain; clarity/texture/dehaze/masked sharpening) | `src/engine/webglPipeline.ts`, `src/engine/shaders.ts` |
| `.cube` 3D LUT parser / writer | `src/engine/cubeLut.ts` |
| HEIC (`heic2any`), telemetry (`exifr`), Display P3 working canvases | `src/engine/decoder.ts` |
| ProRAW / LinearRaw DNG at full bit depth (`utif` + DNG colour pipeline, in a worker) | `src/engine/dngRaw.ts`, `src/engine/dng.worker.ts` |
| P3 → sRGB perceptual gamut mapping + highlight roll-off (WebGL pass) | `src/engine/shaders.ts` (`GAMUT_FRAG`), `src/engine/colorScience.ts` |
| LAN bridge (token, chunked upload, SSE) + phone `/drop` PWA | `server.mjs`, `src/server/bridge.ts`, `src/app/api/bridge/*`, `src/app/drop` |
| Filmstrip selection, Sync Grade, batch `.zip` (`jszip`) | `src/components/studio/Filmstrip.tsx`, `BatchBar.tsx`, `actions.ts` |
| Seamless carousel splitter (N × 1080×1350) | `src/components/studio/carousel.ts`, `CarouselDialog.tsx` |
| Auto-save & crash recovery (`idb-keyval`) | `src/components/studio/persistence.ts` |
| Feed / Story mockup (#000 / #FFF) | `src/components/studio/SocialMockup.tsx` |
| Binary-search quality optimizer + platform specs | `src/engine/smartCompressor.ts` |
| Codec worker: MozJPEG / libwebp (`@jsquash`), Lanczos3, SSIM | `src/engine/compress.worker.ts`, `src/engine/ssim.ts` |
| Ambient-blur / gallery-matte / crop canvas fill, palette | `src/engine/canvasFill.ts` |
| EXIF writer (privacy sanitizer: GPS + serials stripped, camera/lens kept) | `src/engine/exifWriter.ts` |
| ffmpeg.wasm → 1080p60 H.264 High, CRF 18, BT.709, grade baked to a 33³ LUT | `src/engine/videoEngine.ts` |
| Studio UI (3-pane desktop, vaul bottom-sheet mobile) | `src/components/studio/*` |
| The 20 micro-interactions | `src/components/studio/motion/*` |
| Instagram Web companion extension (MV3) | `chrome-extension/` (see its README) |

## Shortcuts

- Hold **`\`** to peek at the original.
- Hold **Alt / ⌥** on the Detail tab to see the sharpening edge mask.
- Scroll or pinch to zoom, drag to pan, double-click to toggle fit / 200%.
- Double-click a slider label to reset it.

## Notes and limits

- **DNG:** LinearRaw DNGs (Apple ProRAW), whether uncompressed or lossless-JPEG, decode from the
  12/14/16-bit sensor data, using float processing and dithering to the 8-bit working texture.
  Bayer-mosaic DNGs, and codecs UTIF can't read (for example JPEG XL in DNG 1.7), fall back to the
  largest embedded preview. Apple's local tone map (ProfileGainTableMap) is not applied, so ProRAW
  opens flatter than in Photos, which leaves a neutral base to grade from.
- **HEIC** decodes natively in Safari. In other browsers it goes through libheif (`heic2any`). Its
  untagged output is re-labelled as Display P3 when the EXIF says the file is wide-gamut.
- **Video** previews live in WebGL. On export, the color stages go through `lut3d` and the
  optics through `unsharp`, `vignette` and `noise`. Clarity, texture and dehaze are preview-only
  for video. HDR (HLG/PQ) sources get a BT.709 matrix but no tone-mapping. The single-threaded
  wasm core is slow on long 4K clips, and files are capped at 2 GB.
- The thresholds (2.4 MB Story, 8 MB Feed, 5 MB X) are KROMA's targets, not published limits.
  Instagram always re-encodes on its servers. KROMA delivers files that survive that encode.
