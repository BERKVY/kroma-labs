# KROMA // Pro Upload — Chrome extension (Manifest V3)

A small companion for **KROMA // LABS**. It adds an unobtrusive **“KROMA // Pro Upload”** pill to
`instagram.com` that helps you get a KROMA export into Instagram Web **without an extra re-encode on
your side**.

## What it does

- **Floating pill + panel** (bottom-left). `Esc` closes it.
- **High-quality checklist**, saved in this browser’s `localStorage`:
  - Exported from KROMA (sRGB · 1080px · under budget)
  - Desktop viewport: checked automatically, live width shown
  - “Upload at highest quality” enabled in the Instagram app
  - No in-app filters or crop (each one triggers a second encode)
- **One-click desktop viewport**: resizes the current window to 1440×960, so Instagram serves its
  desktop uploader.
- **Drop, paste or pick** your export. The extension hands the original file bytes to Instagram’s
  own `<input type="file">` through `DataTransfer`, with no canvas and no recompression. If the
  uploader isn’t open, it clicks **Create**, then **Post** when that menu appears.

## What it can’t do

Instagram always transcodes on its servers. KROMA’s job is to deliver a file that survives this
with as little damage as possible: exact pixel dimensions, sRGB, and a size under the platform
threshold. This extension removes the last manual steps. It does **not** bypass, patch or
intercept Instagram’s pipeline or network traffic.

## Install (unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and select this `chrome-extension/` folder.
4. Open <https://www.instagram.com/> and click the pill.

Works in Chrome, Edge, Brave and Arc (Chromium ≥ 110).

## Permissions

None are requested. The content script only runs on `https://www.instagram.com/*`. The service
worker uses `chrome.windows.update` for the viewport helper, which needs no permission. The
toolbar button opens instagram.com. No analytics and no network requests.

## Files

| File            | Purpose                                                    |
| --------------- | ---------------------------------------------------------- |
| `manifest.json` | MV3 manifest                                               |
| `content.js`    | Pill, checklist, drop/paste zone, uploader hand-off        |
| `styles.css`    | Prefixed (`.kroma-pu-*`) styles, isolated from IG’s CSS    |
| `background.js` | Desktop-viewport resize + toolbar action                   |
