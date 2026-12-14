// KROMA // Pro Upload — service worker.
// The windows API needs no extra permission; we only resize the window the
// request came from, and only when the user clicks "Desktop viewport".
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== "kroma:desktop-viewport" || !sender.tab) return;
  chrome.windows
    .update(sender.tab.windowId, { state: "normal", width: 1440, height: 960 })
    .then(() => sendResponse({ ok: true }))
    .catch((err) => sendResponse({ ok: false, error: String(err) }));
  return true; // async response
});

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: "https://www.instagram.com/" });
});
