# Changelog

All notable changes to **KROMA // LABS** are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) · Versioning: [SemVer](https://semver.org/).

## [Unreleased]

## [1.1.0] - 2026-12-15

### Added
- **Device & Media Hub**: three lossless ingest channels in one panel. / *Tek panelde üç kayıpsız içe aktarma kanalı.*
- **Wireless iPhone → PC bridge**:
  - QR code for `http://<LAN-IP>:3000/drop?token=…`. The server binds to `0.0.0.0` and auto-detects the Wi-Fi IPv4 address. / *QR kodlu kablosuz köprü; Wi-Fi IP'si otomatik bulunur.*
  - `/drop` mobile PWA: multi-file picking, 4 MB chunked binary upload with resume and retry, live progress, SSE push into the studio. Bytes are never re-encoded (SHA-256 verified). / *Parçalı yükleme, canlı ilerleme, birebir aynı dosya.*
  - Security: token-gated uploads, loopback-only file hand-off, DNS-rebinding Host guard, extension allow-list, sanitised filenames. / *Token, yalnızca yerel erişim, Host koruması.*
- **USB-C / folder watcher**: File System Access API, recursive scan that skips system folders, 3 s polling for new DNG/HEIC/JPG/MOV, resume after reload. Falls back to folder import in other browsers. / *Klasör izleyici; yeni dosyalar canlı gelir.*
- **Paste & folder drop**: Ctrl/⌘+V pastes screenshots anywhere with timestamped names; dropping a folder imports everything inside it. / *Panodan yapıştırma ve klasör sürükle-bırak.*
- **ProRAW / LinearRaw DNG at full bit depth** (`utif`): decoded in a worker through a real DNG colour pipeline (black/white level, AsShotNeutral, Forward/ColorMatrix, Bradford, BaselineExposure, orientation). / *ProRAW 16-bit doğrusal çözümleme.*
- **Display P3 → sRGB perceptual gamut mapping**: WebGL pass with ACES-style gamut compression and soft highlight roll-off, so wide-gamut iPhone photos no longer clip on Windows/Chrome. / *P3 → sRGB algısal gamut eşleme.*
- **Filmstrip queue**:
  - Ctrl/⌘- and Shift-click selection, plus **Sync Grade → Selected / All**. / *Çoklu seçim ve renk ayarını senkronlama.*
  - **Batch export as one `.zip`** (`jszip`, STORE). / *Toplu dışa aktarım tek .zip.*
- **Seamless Carousel**: splits a wide or panoramic photo into 2×/3×/4× pixel-exact 1080×1350 slides with no overlap, auto-suggests the slide count, and lets you set the crop position. / *Kesintisiz Instagram karuseli.*
- **Auto-save & crash recovery** (`idb-keyval`): files, per-frame grades, LUTs and delivery settings survive a refresh. / *Otomatik kayıt ve çökme kurtarma.*
- **Feed / Story mockup**: live simulator against pure `#000` and `#FFF` app chrome. / *Feed ve Story önizleme modu.*
- **Versioning**:
  - Version badge in the header opens the changelog modal. / *Sürüm rozeti ve değişiklik günlüğü.*
  - `npm run release` (SemVer bump + CHANGELOG + commit + tag) and `CLAUDE.md` workflow docs. / *Otomatik sürüm yayınlama betiği.*

### Changed
- `npm run dev` / `npm start` now run through `server.mjs` (LAN-reachable); `npm run dev:next` is the plain Next dev server. / *Geliştirme sunucusu artık yerel ağdan erişilebilir.*
- Batch export packs a single `.zip` by default and respects the filmstrip selection. / *Toplu dışa aktarım varsayılan olarak .zip.*
- libheif HEIC output is re-labelled as Display P3 when the EXIF reports wide gamut, so colours are no longer washed out. / *HEIC renk solukluğu giderildi.*

### Fixed
- Wide-gamut sources were hard-clipped by the browser's sRGB conversion; they are now gamut-mapped. / *Geniş gamut kırpılması düzeltildi.*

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
