/* KROMA // Pro Upload — content script for instagram.com
 *
 * Adds a floating pill + panel that:
 *   • shows a high-quality delivery checklist (persisted locally)
 *   • detects whether the page is in a desktop-width viewport (≥ 1280px)
 *   • accepts a dropped / pasted KROMA export and hands the *original bytes*
 *     to Instagram's own file input (no canvas, no re-encode on our side)
 */
(() => {
  if (window.__kromaProUpload) return;
  window.__kromaProUpload = true;

  const STORE_KEY = "kroma-pro-upload.checklist.v1";
  const ACCEPT = /^(image\/(jpeg|png|webp|heic|heif)|video\/(mp4|quicktime))$/;
  const MAX_BYTES = 650 * 1024 * 1024;

  const CHECKS = [
    { id: "kroma", label: "Exported from KROMA", hint: "sRGB · 1080px · under the platform budget" },
    { id: "viewport", label: "Desktop viewport", hint: "≥ 1280px wide uses the full-resolution uploader", auto: true },
    { id: "hq", label: "High-quality uploads on", hint: "Instagram app → Settings → Media quality → Upload at highest quality" },
    { id: "noedit", label: "No in-app filters or crop", hint: "Any edit inside Instagram triggers a second encode" },
  ];

  const state = {
    open: false,
    file: null,
    checks: load(),
  };

  function load() {
    try {
      return JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    } catch {
      return {};
    }
  }
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.checks));
    } catch {
      /* storage blocked: checklist stays in memory */
    }
  }

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // ── DOM ────────────────────────────────────────────────────────────────
  const root = el("div", "kroma-pu-root");
  root.setAttribute("data-kroma", "");

  const pill = el("button", "kroma-pu-pill");
  pill.type = "button";
  pill.setAttribute("aria-expanded", "false");
  pill.innerHTML =
    '<span class="kroma-pu-dot"></span><span class="kroma-pu-brand">KROMA <b>//</b> Pro Upload</span>';

  const panel = el("div", "kroma-pu-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "KROMA Pro Upload");
  panel.hidden = true;

  const head = el("div", "kroma-pu-head");
  head.append(el("span", "kroma-pu-title", "Pro Upload"), el("span", "kroma-pu-badge", "sRGB · 1080"));
  const close = el("button", "kroma-pu-close", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  head.append(close);

  const list = el("ul", "kroma-pu-list");
  const viewportStatus = el("span", "kroma-pu-vp");

  for (const c of CHECKS) {
    const li = el("li", "kroma-pu-item");
    const box = el("button", "kroma-pu-check");
    box.type = "button";
    box.setAttribute("role", "checkbox");
    box.dataset.id = c.id;
    const txt = el("span", "kroma-pu-txt");
    txt.append(el("span", "kroma-pu-label", c.label), el("span", "kroma-pu-hint", c.hint));
    if (c.id === "viewport") txt.append(viewportStatus);
    li.append(box, txt);
    list.append(li);
    if (!c.auto) {
      box.addEventListener("click", () => {
        state.checks[c.id] = !state.checks[c.id];
        save();
        render();
      });
    } else {
      box.disabled = true;
    }
  }

  const vpBtn = el("button", "kroma-pu-btn kroma-pu-ghost", "Resize to desktop viewport (1440×960)");
  vpBtn.type = "button";

  const drop = el("div", "kroma-pu-drop");
  drop.tabIndex = 0;
  drop.innerHTML =
    '<span class="kroma-pu-drop-title">Drop or paste your KROMA export</span><span class="kroma-pu-drop-hint">JPEG · WebP · PNG · MP4 — original bytes, no re-encode</span>';

  const fileInfo = el("div", "kroma-pu-file");
  fileInfo.hidden = true;

  const send = el("button", "kroma-pu-btn kroma-pu-primary", "Send to Instagram uploader");
  send.type = "button";
  send.disabled = true;

  const status = el("p", "kroma-pu-status");
  status.setAttribute("aria-live", "polite");

  panel.append(head, list, vpBtn, drop, fileInfo, send, status);
  root.append(panel, pill);
  document.documentElement.append(root);

  // ── behaviour ──────────────────────────────────────────────────────────
  function isDesktop() {
    return window.innerWidth >= 1280;
  }

  function render() {
    state.checks.viewport = isDesktop();
    for (const box of list.querySelectorAll(".kroma-pu-check")) {
      const on = !!state.checks[box.dataset.id];
      box.setAttribute("aria-checked", String(on));
      box.classList.toggle("is-on", on);
    }
    viewportStatus.textContent = `Now ${window.innerWidth}px ${isDesktop() ? "✓" : "— too narrow"}`;
    viewportStatus.classList.toggle("is-warn", !isDesktop());
    panel.hidden = !state.open;
    pill.setAttribute("aria-expanded", String(state.open));
    root.classList.toggle("is-open", state.open);
    send.disabled = !state.file;
  }

  function setStatus(msg, tone = "") {
    status.textContent = msg;
    status.className = `kroma-pu-status ${tone ? `is-${tone}` : ""}`;
  }

  function shake(node) {
    node.classList.remove("is-shake");
    void node.offsetWidth;
    node.classList.add("is-shake");
  }

  async function describe(file) {
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    let dims = "";
    if (file.type.startsWith("image/")) {
      try {
        const bmp = await createImageBitmap(file);
        dims = `${bmp.width}×${bmp.height} · `;
        const warn = bmp.width > 1080 && !/KROMA_X/i.test(file.name);
        bmp.close();
        if (warn) setStatus("Wider than 1080px: Instagram will downscale (and re-encode) it.", "warn");
      } catch {
        /* undecodable preview: still uploadable */
      }
    }
    fileInfo.textContent = `${file.name}\n${dims}${mb} MB · ${file.type || "unknown type"}`;
    fileInfo.hidden = false;
  }

  function accept(file) {
    if (!file) return;
    if (!ACCEPT.test(file.type)) {
      shake(drop);
      setStatus(`Unsupported type: ${file.type || file.name}`, "error");
      return;
    }
    if (file.size > MAX_BYTES) {
      shake(drop);
      setStatus("File is too large for Instagram Web.", "error");
      return;
    }
    state.file = file;
    setStatus(/KROMA/i.test(file.name) ? "KROMA export detected — ready to send." : "Ready to send.", "ok");
    describe(file);
    render();
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function findUploadInput() {
    const inputs = [...document.querySelectorAll('input[type="file"]')].filter((i) => !root.contains(i));
    return (
      inputs.find((i) => /image|video/.test(i.accept || "")) ||
      inputs[0] ||
      null
    );
  }

  function clickByLabel(labels) {
    for (const label of labels) {
      const svg = document.querySelector(`svg[aria-label="${label}"]`);
      const target = svg?.closest('a, button, [role="button"], [role="link"]');
      if (target) {
        target.click();
        return true;
      }
    }
    return false;
  }

  async function waitForInput(timeout = 6000) {
    const t0 = performance.now();
    while (performance.now() - t0 < timeout) {
      const input = findUploadInput();
      if (input) return input;
      // Newer layouts open a small menu ("Post" / "Live" …) after "Create".
      const post = [...document.querySelectorAll('a, [role="link"], [role="button"], [role="menuitem"]')].find(
        (n) => !root.contains(n) && /^\s*Post\s*$/i.test(n.textContent || ""),
      );
      if (post) post.click();
      await sleep(250);
    }
    return null;
  }

  async function sendToInstagram() {
    if (!state.file) return;
    send.disabled = true;
    setStatus("Opening Instagram’s uploader…");
    let input = findUploadInput();
    if (!input) {
      const opened = clickByLabel(["New post", "Create", "Yeni gönderi", "Oluştur"]);
      if (!opened) {
        setStatus("Couldn’t find “Create”. Open it manually, then press Send again.", "warn");
        send.disabled = false;
        return;
      }
      input = await waitForInput();
    }
    if (!input) {
      setStatus("Uploader didn’t appear. Click Create → Post, then press Send again.", "warn");
      send.disabled = false;
      return;
    }
    try {
      const dt = new DataTransfer();
      dt.items.add(state.file);
      input.files = dt.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      setStatus("Handed to Instagram. Skip filters & crop, then Share.", "ok");
    } catch (err) {
      setStatus(`Instagram rejected the hand-off (${err?.message || err}). Use “Select from computer”.`, "error");
    } finally {
      send.disabled = !state.file;
    }
  }

  pill.addEventListener("click", () => {
    state.open = !state.open;
    render();
  });
  close.addEventListener("click", () => {
    state.open = false;
    render();
  });
  vpBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "kroma:desktop-viewport" }, (res) => {
      if (chrome.runtime.lastError || !res?.ok) setStatus("Couldn’t resize this window (is it maximised or fullscreen?).", "warn");
      else setStatus("Window resized to 1440×960.", "ok");
      setTimeout(render, 300);
    });
  });
  send.addEventListener("click", sendToInstagram);

  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.stopPropagation();
    drop.classList.add("is-over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    drop.classList.remove("is-over");
    accept(e.dataTransfer?.files?.[0]);
  });
  drop.addEventListener("click", () => {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = "image/jpeg,image/png,image/webp,video/mp4,video/quicktime";
    picker.onchange = () => accept(picker.files?.[0]);
    picker.click();
  });

  // Paste while the panel is open.
  window.addEventListener(
    "paste",
    (e) => {
      if (!state.open) return;
      const item = [...(e.clipboardData?.items || [])].find((i) => i.kind === "file");
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();
      const f = item.getAsFile();
      if (f) accept(new File([f], f.name && f.name !== "image.png" ? f.name : "KROMA_clipboard.png", { type: f.type }));
    },
    true,
  );

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) {
      state.open = false;
      render();
    }
  });
  window.addEventListener("resize", render);
  render();
})();
