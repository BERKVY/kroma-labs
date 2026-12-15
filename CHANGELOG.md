# Changelog

All notable changes to **KROMA // LABS** are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) · Versioning: [SemVer](https://semver.org/).

## [Unreleased]

## [1.3.0] - 2026-12-15

### Added
- **10-bit HDR video export**: HLG and PQ clips stay HDR as HEVC Main10 (`hvc1`, BT.2020, HLG), with your grade applied. / *Gerçek 10-bit HDR video dışa aktarma.*
  - New profiles: **TikTok 4K 60fps HDR Master** (2160×3840) and **IG Reels 2K / 1080p 60fps HDR**. / *TikTok ve Reels için HDR profilleri.*
  - Choose **Preserve HDR** or **Tone-map to SDR**. SDR clips are never relabelled as HDR. / *HDR koru veya SDR'ye dönüştür.*
  - Runs on a multi-threaded ffmpeg.wasm core, which also makes H.264 exports about three times faster.
- **Story Video for music**: turns a photo into a 6-second 1080×1920, 60 fps MP4, static or with a gentle 3 % zoom. / *Müzikli hikâyeler için fotoğraftan 60 fps video.*
- `[BETA]` **iPhone HDR Gain Map Preserver**: graded JPEGs keep the original's HDR highlights (HEIC, iPhone JPEG, Ultra HDR). / *iPhone HDR parlaklık haritası korunur.*
- **Pro encoding tricks**: output sharpening (0.6 px, 18 %), anti-banding night dither (1.5 %), and a strict 60 fps + GOP 60 + 320 kb/s 48 kHz lock. / *Profesyonel kodlama seçenekleri.*
- **Send to iPhone (QR)** on the export summary: scan to save the export on your phone, no cable. / *Dışa aktarılan dosyayı QR ile iPhone'a gönder.*
- **Pairing without a shared Wi-Fi**: direct WebRTC transfer between phone and PC, SHA-256 verified. Used automatically when the LAN bridge isn't available. / *Aynı ağ olmadan doğrudan eşleşme.*
- **One-click start on Windows**: `Start-KROMA.bat`, a windowless `Start-KROMA.vbs`, and a desktop shortcut script. / *Tek tıkla başlatma ve masaüstü kısayolu.*
- **Static build for GitHub Pages** (`STATIC_EXPORT=true`) with a deploy workflow. / *GitHub Pages için statik sürüm.*
- `[WIP]` **Indoor Cast Fix**: neutralises yellow and orange indoor light. / *İç mekân sarı ışık düzeltme.*
- `[WIP]` **Neon & Stage Light Tamer**: calms clipped blue, purple and red LED light. / *Neon ve sahne ışığı yumuşatma.*

### Changed
- The "Output sharpening" toggle now uses a finer, luminance-only kernel and applies to video too.
- The video preview pauses during export, so encoding gets the CPU.

### Fixed
- HDR clips exported as SDR are tone-mapped; they used to come out flat and washed out. / *HDR → SDR renkleri düzeltildi.*
- Portrait iPhone clips stored sideways no longer go through the blurred-background fill.
- The carousel ignores Labs tools that are switched off, like every other export.
- Auto-Horizon measures small tilts correctly on sharp 12 MP photos. / *Otomatik ufuk küçük eğimleri doğru ölçüyor.*
- Gold text is readable in the light theme.

## [1.2.0] - 2026-12-15

### Fixed
- **Blank canvas on 4K iPhone photos** (e.g. a 3024×4032 Display P3 JPEG sent over Wi-Fi): the filmstrip thumb rendered but the WebGL preview, histogram and preset cards stayed empty. Root cause: when the GPU context was lost (driver reset, sleep/resume, GPU-process crash, iGPU memory pressure), the engine marked itself lost and never recovered, and `dispose()` killed the context of a `<canvas>` React could re-use. / *4K iPhone fotoğraflarında boş tuval düzeltildi.*
  - The engine now rebuilds every GL resource on `webglcontextrestored` and re-uploads the last frame and LUT. If no restore arrives within 2.5 s, a fresh `<canvas>` is mounted (up to 3 times). / *GPU bağlamı kaybolunca otomatik kurtarma.*
  - **2D canvas fallback renderer** keeps the frame, histogram and preset thumbs alive with an approximate grade while WebGL is lost or blocked. / *WebGL yoksa 2D yedek görüntüleyici.*
  - Every upload is verified (GL errors, framebuffer status, texel readback) and retried on the sRGB path. P3 frames upload with `UNPACK_COLORSPACE_CONVERSION_WEBGL = NONE`. / *Doku yüklemesi doğrulanıyor.*
  - Previews larger than `MAX_TEXTURE_SIZE` are auto-downscaled for the texture only; the decoded full-resolution pixels still feed export. / *GPU doku sınırına göre otomatik küçültme.*
  - Explicit redraw, histogram and preset-thumb refresh after every upload (works in background tabs too), on filmstrip switch, on Wi-Fi receipt and when the tab becomes visible again. / *Yüklemeden hemen sonra yeniden çizim.*

### Added
- **HandBrake-style Export Advisor**: two philosophies per platform. / *HandBrake tarzı dışa aktarma danışmanı.*
  - `[SWEET SPOT // ANTI-CRUSH]` (default) and `[MAX CEILING // NATIVE]`:
    - **TikTok**: "TikTok 1080p60 High-Bitrate" / "TikTok 4K 60fps Master" (2160×3840, H.264 High@5.2, BT.709). Includes a TikTok UI safe-zone overlay and an "Allow high-quality uploads" checklist.
    - **Instagram**: "IG Anti-Crush 1080p60 / Story" (exact 1080×1920 / 1080×1350, sRGB, ~2.2 MB photo ceiling) / "IG Force High-Res". Selecting 4K for Instagram shows a live warning with a 1-click switch back to Anti-Crush.
    - **X**: "X Clean 2K / 1080p60" / "X 4K Photo / 1080p60 Video", plus a `[BETA]` *Lossless PNG Alpha Bypass* (1 px at 254/255 alpha, kept under 5 MB, honestly labelled as unverified since X's 2019 PNG rules).
  - **Manual override**: resolution (Original / 4K / 1440p / 1080p), frame rate (Original / 60 / 30, never up-samples; 119.88 → 59.94 clean decimation), H.264 High (HEVC shown as "soon": libx265 stalls in the single-threaded ffmpeg.wasm core), CRF slider, exact target MB (video switches to single-pass ABR).
  - New **TikTok** delivery surface (1080×1920).
- **🧪 KROMA LABS (BETA / WIP)** header drawer: toggle everyday creator tools with `BETA` (amber) / `WIP` (cyan) badges and **Promote to Core (Remove Tag)**. Persisted in localStorage plus a shipped feature-flag config (`src/config/featureFlags.ts`). / *Deneysel araçlar çekmecesi.*
- **Magic Polish**: one-click, 0–100 % auto-enhance (highlight recovery, shadow lift, skin-safe colour, micro-contrast). / *Tek tıkla otomatik iyileştirme.*
- `[BETA]` **CineStill Halation & Optical Bloom** WebGL pass (threshold, radius, intensity). / *Film halation efekti.*
- `[WIP]` **Spot Heal & Skin Smooth brush**: paint directly on the canvas. / *Leke giderme ve cilt yumuşatma fırçası.*
- `[WIP]` **Night & Low-Light Denoise**: edge-preserving, at the sensor's native pixel pitch. / *Gece fotoğrafı gürültü azaltma.*
- `[WIP]` **Auto-Horizon Leveler** with rule-of-thirds / golden-ratio overlays. / *Otomatik ufuk düzeltme.*

### Changed
- Video export is driven by the advisor plan: exact 9:16 frames for TikTok, Story and Reels; aspect-fit elsewhere; CRF with a VBV ceiling, or ABR for a target size.
- `CLAUDE.md`: every release now ships 2–3 WIP creator tools through Labs.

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
