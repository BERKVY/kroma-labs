# Changelog

All notable changes to **KROMA // LABS** are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) · Versioning: [SemVer](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-12-15

### Added
- Real-time WebGL2 grading pipeline: light, color, 8-band HSL mixer, 5-point RGB + Luma curves, `.cube` 3D LUTs, clarity / texture / dehaze, edge-masked sharpening, vignette, film grain.
- HEIC (`heic2any`), ProRAW DNG embedded-preview decode and camera telemetry (`exifr`).
- Smart anti-compression export: Lanczos3 resize, MozJPEG / WebP binary-search quality optimizer, SSIM retention score, sRGB enforcement.
- Ambient-blur, gallery-matte and crop fills for Story / Feed / X delivery.
- Privacy EXIF sanitizer (GPS + serial numbers stripped, camera / lens kept).
- ffmpeg.wasm video delivery: 1080p60 H.264 High, CRF 18, BT.709, grade baked to a 33³ LUT.
- Obsidian Darkroom / Alabaster Gallery themes, 3-pane desktop and bottom-sheet mobile layouts, 20 micro-interactions.
- IG Web Pro Delivery modal and the `KROMA // Pro Upload` Manifest V3 Chrome extension.
