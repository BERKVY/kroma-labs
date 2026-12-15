// Builds (when stale) and serves the two production flavours.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const DIST = ".next-e2e";
const BASE = "/kroma-labs";
const at = (...p) => path.join(ROOT, ...p);

function newest(p) {
  const st = fs.statSync(p, { throwIfNoEntry: false });
  if (!st) return 0;
  return st.isDirectory() ? Math.max(0, ...fs.readdirSync(p).map((f) => newest(path.join(p, f)))) : st.mtimeMs;
}
const stale = (marker) => {
  const built = fs.statSync(marker, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  return Math.max(...["src", "public", "package.json", "next.config.ts", "CHANGELOG.md"].map((p) => newest(at(p)))) > built;
};

function nextBuild(label, env) {
  console.log(`  building ${label}…`);
  // Next adds the dist dir to tsconfig.app.json; put the tracked file back afterwards.
  const tsconfigs = ["tsconfig.app.json", "tsconfig.json"].map((f) => [at(f), fs.readFileSync(at(f))]);
  try {
    const r = spawnSync(process.execPath, [at("node_modules/next/dist/bin/next"), "build"], { cwd: ROOT, env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", ...env }, encoding: "utf8" });
    if (r.status) throw new Error(`${label} build failed\n${r.stdout}\n${r.stderr}`);
  } finally {
    for (const [f, data] of tsconfigs) if (!fs.readFileSync(f).equals(data)) fs.writeFileSync(f, data);
  }
}

/** Node server build + `server.mjs --prod`. */
export async function startNodeServer({ port, build }) {
  if (build || stale(at(DIST, "BUILD_ID"))) nextBuild("node server", { KROMA_DIST_DIR: DIST, STATIC_EXPORT: "" });
  const env = { ...process.env, KROMA_DIST_DIR: DIST, PORT: String(port), NEXT_TELEMETRY_DISABLED: "1" };
  const child = spawn(process.execPath, ["server.mjs", "--prod"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const url = `http://localhost:${port}`;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`server.mjs exited (${child.exitCode})\n${log}`);
    if (await fetch(`${url}/api/bridge/info`).then((r) => r.ok, () => false)) return { url, log: () => log, stop: () => child.kill() };
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error(`server.mjs did not answer\n${log}`);
}

const TYPES = { html: "text/html; charset=utf-8", js: "application/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json", svg: "image/svg+xml", wasm: "application/wasm", woff2: "font/woff2", txt: "text/plain", ico: "image/x-icon", png: "image/png" };

/**
 * The static export the way GitHub Pages serves it: below /kroma-labs, directory
 * indexes, redirect to the trailing slash, 404.html, and no COOP / COEP headers.
 * E2E_STATIC_DIR points at an existing export instead of ./out.
 */
export async function startPages({ port, build }) {
  const own = !process.env.E2E_STATIC_DIR;
  const dir = process.env.E2E_STATIC_DIR ?? at("out");
  if (own && (build || stale(path.join(dir, "index.html")))) {
    // The static flavour has no distDir of its own: it builds in .next, where `npm run dev` lives.
    if (await fetch("http://localhost:3000", { signal: AbortSignal.timeout(1500) }).then(() => true, () => false))
      throw new Error("Port 3000 is in use. A static build would overwrite the .next folder of a running dev server: stop it, or set E2E_STATIC_DIR.");
    nextBuild("static export", { STATIC_EXPORT: "true", BASE_PATH: BASE, KROMA_DIST_DIR: "" });
  }
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (status, file) => {
      requests.push({ path: url.pathname, status });
      const body = fs.readFileSync(file);
      res.writeHead(status, { "content-type": TYPES[file.split(".").pop()] ?? "application/octet-stream", "content-length": body.length, "access-control-allow-origin": "*", "cache-control": "max-age=600" });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    const miss = () => send(404, path.join(dir, "404.html"));
    if (url.pathname !== BASE && !url.pathname.startsWith(`${BASE}/`)) return miss();
    let file = path.join(dir, decodeURIComponent(url.pathname.slice(BASE.length)));
    if (!path.resolve(file).startsWith(path.resolve(dir))) return miss();
    if (fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()) {
      if (!url.pathname.endsWith("/")) {
        requests.push({ path: url.pathname, status: 301 });
        return void res.writeHead(301, { location: `${url.pathname}/${url.search}` }).end();
      }
      file = path.join(file, "index.html");
    }
    return fs.existsSync(file) ? send(200, file) : miss();
  });
  await new Promise((ok, no) => server.once("error", no).listen(port, "127.0.0.1", ok));
  return {
    url: `http://localhost:${port}${BASE}/`,
    requests,
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
