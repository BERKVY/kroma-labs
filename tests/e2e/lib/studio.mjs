// Drives the production studio through its real controls (no test handle exists there).
import path from "node:path";

const EXPORT = /^(Optimize & Export|Exported)$/;

export class Studio {
  constructor(page, dir) {
    this.page = page;
    this.dir = dir;
    this.n = 0;
  }

  async open(url) {
    await this.page.goto(url);
    await this.page.getByRole("button", { name: "Add media" }).first().waitFor();
    return this;
  }

  /** Through the filmstrip's own file input; resolves when every frame is decoded. */
  async import(...files) {
    const before = await this.page.getByRole("button", { name: /^Open / }).count();
    await this.page.locator('input[type=file][accept*=".cube"]').first().setInputFiles(files);
    await this.page.getByRole("button", { name: /^Open / }).nth(before + files.length - 1).waitFor({ timeout: 60000 });
    for (const f of files) await this.page.locator(`button[aria-label="Open ${path.basename(f)}"]:enabled`).first().waitFor();
    if (!before) await this.page.locator("button[aria-current=true]").waitFor();
  }
  /** Open one frame of the filmstrip. */
  async select(file) {
    const b = this.page.getByRole("button", { name: `Open ${path.basename(file)}` });
    await b.click();
    await this.page.locator(`button[aria-current=true][aria-label="Open ${path.basename(file)}"]`).waitFor();
  }

  async family(name) {
    await this.page.locator(`[aria-label="Delivery platform family"]`).getByRole("radio", { name, exact: true }).click();
  }
  /** IG Story, IG Feed 4:5, Reels… through the platform menu. */
  async surface(name) {
    await this.page.getByRole("button", { name: "Delivery platform", exact: true }).click();
    await this.page.getByRole("option", { name }).click();
    await this.page.getByRole("button", { name: "Delivery platform", exact: true }).waitFor();
  }
  /** One of the philosophy cards, by its profile name. */
  async profile(name) {
    const card = this.page.getByRole("radiogroup", { name: "Export philosophy" }).getByRole("radio", { name });
    await card.click();
    if ((await card.getAttribute("aria-checked")) !== "true") throw new Error(`profile ${name} did not activate`);
  }
  async option(group, name) {
    await this.page.locator(`[aria-label="${group}"]`).getByRole("radio", { name }).click();
  }
  /** The VIDEO line of the advisor's spec table. */
  async spec(row = "VIDEO") {
    const text = await this.page.locator('[aria-label="Resolved export spec"] > span', { hasText: row }).innerText();
    return text.replace(row, "").trim();
  }

  async toggle(label, on) {
    const box = this.page.getByRole("checkbox", { name: label });
    if (((await box.getAttribute("aria-checked")) === "true") !== on) await box.click();
  }

  /** Sliders by label: keyboard only, so the value is exact. */
  async slider(label, value) {
    const thumb = this.page.locator(`[data-slot=slider][aria-label="${label}"] [role=slider]`);
    await thumb.focus();
    const [min, max] = [Number(await thumb.getAttribute("aria-valuemin")), Number(await thumb.getAttribute("aria-valuemax"))];
    await this.page.keyboard.press(value - min < max - value ? "Home" : "End");
    for (let i = 0; i < 400; i++) {
      const now = Number(await thumb.getAttribute("aria-valuenow"));
      const gap = value - now;
      if (Math.abs(gap) < 1e-6) return;
      await this.page.keyboard.press(Math.abs(gap) >= 10 ? (gap > 0 ? "PageUp" : "PageDown") : gap > 0 ? "ArrowRight" : "ArrowLeft");
    }
    throw new Error(`slider ${label} never reached ${value}`);
  }

  async lab(name, on) {
    await this.page.getByRole("button", { name: "KROMA Labs (BETA / WIP)" }).click();
    const sw = this.page.getByRole("switch", { name: `Enable ${name}` });
    await sw.waitFor();
    if (((await sw.getAttribute("aria-checked")) === "true") !== on) await sw.click();
    await this.page.keyboard.press("Escape");
    await sw.waitFor({ state: "detached" });
  }

  /** Click, wait for the real download, store it. Fails fast on the studio's own error toast. */
  async download(click, timeout = 180000) {
    const bad = this.page.locator("[data-sonner-toast] .border-destructive\\/50");
    const started = this.page.waitForEvent("download", { timeout });
    started.catch(() => 0);
    await click();
    const first = await Promise.race([started, bad.first().waitFor({ timeout }).then(() => bad.first().innerText(), () => started)]);
    if (typeof first === "string") throw new Error(`studio says: ${first}`);
    const file = path.join(this.dir, `${String(++this.n).padStart(2, "0")}_${first.suggestedFilename()}`);
    await first.saveAs(file);
    return file;
  }
  async export(timeout) {
    const b = this.page.getByRole("button", { name: EXPORT });
    const file = await this.download(() => b.click(), timeout);
    await this.page.getByText("Export summary").waitFor();
    return file;
  }
  async summary() {
    return (await this.page.locator("div.rounded-xl", { has: this.page.getByText("Export summary") }).last().innerText()).replace(/\s+/g, " ");
  }
}
