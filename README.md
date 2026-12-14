# KROMA // LABS

A local-first color grading, anti-compression and social delivery workstation. Decoding,
grading, encoding and video transcoding all run in the browser. There are no paid APIs and
no uploads.

## Quick start

```bash
npm install        # also copies the ffmpeg.wasm core into public/ffmpeg (postinstall)
npm run dev        # http://localhost:3000
```

Production:

```bash
npm run build && npm start
```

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
| HEIC (`heic2any`), ProRAW DNG embedded preview, telemetry (`exifr`) | `src/engine/decoder.ts` |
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

- **ProRAW (DNG)** opens through its embedded full-size JPEG preview. The browser does no RAW
  demosaicing.
- **HEIC** decodes natively in Safari. In other browsers it goes through libheif (`heic2any`),
  which drops the embedded ICC profile, so a P3 HEIC can lose a little saturation there.
- **Video** previews live in WebGL. On export, the color stages go through `lut3d` and the
  optics through `unsharp`, `vignette` and `noise`. Clarity, texture and dehaze are preview-only
  for video. HDR (HLG/PQ) sources get a BT.709 matrix but no tone-mapping. The single-threaded
  wasm core is slow on long 4K clips, and files are capped at 2 GB.
- The thresholds (2.4 MB Story, 8 MB Feed, 5 MB X) are KROMA's targets, not published limits.
  Instagram always re-encodes on its servers. KROMA delivers files that survive that encode.
