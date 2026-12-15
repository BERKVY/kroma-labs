#!/usr/bin/env node
/**
 * One-click launcher behind Start-KROMA.bat / Start-KROMA.vbs.
 *
 *   node scripts/launch.mjs            run in this window (close it = stop)
 *   node scripts/launch.mjs --detach   hidden background server, then exit
 *   node scripts/launch.mjs --stop     stop the background server
 *   --no-open                          don't open the browser
 *
 * Already running → just opens the tab. Otherwise: install packages if needed,
 * build if the sources changed, start `server.mjs --prod`. While that happens a
 * small "starting" page answers on the same port and reloads into the studio.
 * Uses its own build folder (.next-app) so `npm run dev` never invalidates it.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const has = (f) => process.argv.includes(f);
const detach = has("--detach");
const port = Number(process.env.PORT || 3000);
const url = `http://localhost:${port}`;
const DIST = ".next-app";
const STATE = path.join(root, ".kroma");
const PID = path.join(STATE, "server.pid");
const LOG = path.join(STATE, "launcher.log");
const env = { ...process.env, PORT: String(port), KROMA_DIST_DIR: DIST, NEXT_TELEMETRY_DISABLED: "1" };
fs.mkdirSync(STATE, { recursive: true });
if (detach) fs.writeFileSync(LOG, "");

const say = (m) => {
  if (detach) fs.appendFileSync(LOG, `${m}\n`);
  else console.log(`  ${m}`);
};
const die = (m) => {
  say(`✖ ${m}`);
  process.exit(1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * "kroma" = our server answers, "busy" = something else owns the port, "free".
 * Plain http, not fetch: exiting with pooled fetch sockets open crashes Node on Windows.
 */
function probe() {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/api/bridge/info", agent: false, timeout: 4000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (body += d));
      res.on("error", () => resolve("busy"));
      res.on("end", () => resolve(/"token":"[a-f0-9]{32}"/.test(body) ? "kroma" : "busy"));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (e) => resolve(e.code === "ECONNREFUSED" ? "free" : "busy"));
  });
}

function openBrowser() {
  if (has("--no-open")) return;
  const [cmd, args] =
    process.platform === "win32" ? ["explorer.exe", [url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => say(`Open ${url}`)).unref();
}

function run(label, script, args) {
  say(label);
  const out = detach ? fs.openSync(LOG, "a") : "inherit";
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [script, ...args], { env, stdio: ["ignore", out, out], windowsHide: true });
    p.on("error", () => resolve(1));
    p.on("exit", (code) => resolve(code ?? 1));
  });
}

function newest(p) {
  const st = fs.statSync(p, { throwIfNoEntry: false });
  if (!st) return 0;
  return st.isDirectory() ? Math.max(0, ...fs.readdirSync(p).map((f) => newest(path.join(p, f)))) : st.mtimeMs;
}

/** Only ever kills the process we recorded, and only if it still is our server. */
function stop() {
  const pid = Number(fs.existsSync(PID) ? fs.readFileSync(PID, "utf8") : 0);
  if (!pid) return say("KROMA is not running in the background.");
  fs.rmSync(PID, { force: true });
  if (process.platform === "win32") {
    const q = spawnSync("powershell.exe", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: "utf8", windowsHide: true });
    if (!q.stdout?.includes("server.mjs")) return say("KROMA was already stopped.");
  }
  try {
    process.kill(pid);
    say("KROMA stopped.");
  } catch {
    say("KROMA was already stopped.");
  }
}

const SPLASH = `<!doctype html><meta charset="utf-8"><title>KROMA // LABS</title><style>
body{margin:0;height:100vh;display:grid;place-items:center;background:#09090b;color:#e4e4e7;font:14px ui-monospace,Consolas,monospace;letter-spacing:.12em;text-align:center}
b{color:#f59e0b}i{display:block;width:180px;height:2px;margin:22px auto;background:#27272a;overflow:hidden}
i:after{content:"";display:block;width:40%;height:100%;background:#f59e0b;animation:a 1.2s ease-in-out infinite alternate}
@keyframes a{to{transform:translateX(150%)}}small{color:#71717a;letter-spacing:.04em}</style>
<div>KROMA <b>//</b> LABS<i></i><small>Preparing the studio. The first start can take a few minutes.</small></div>
<script>setInterval(async()=>{try{const r=await fetch("/api/bridge/info",{cache:"no-store"});if(r.ok&&(await r.json()).token)location.reload()}catch{}},1200)</script>`;

if (has("--stop")) {
  stop();
  process.exit(0);
}

const state = await probe();
if (state === "kroma") {
  say(`KROMA is already running: ${url}`);
  openBrowser();
  process.exit(0);
}
if (state === "busy") die(`Port ${port} is used by another program. Close it, or set PORT to a free port.`);

const splash = http.createServer((req, res) => {
  const api = req.url?.startsWith("/api/");
  res.writeHead(api ? 503 : 200, { "content-type": api ? "application/json" : "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(api ? "{}" : SPLASH);
});
await new Promise((ok) => splash.once("error", () => die(`Port ${port} is not available.`)).listen(port, "127.0.0.1", ok));
openBrowser();

// --- dependencies: install when missing or when package-lock.json changed.
const lockStamp = path.join(STATE, "deps.sha256");
// Ignore our own version number, or every release would look like new dependencies.
const lockJson = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
delete lockJson.version;
delete lockJson.packages?.[""]?.version;
const lock = createHash("sha256").update(JSON.stringify(lockJson)).digest("hex");
const stamped = fs.existsSync(lockStamp) ? fs.readFileSync(lockStamp, "utf8") : null;
if (!fs.existsSync("node_modules/next") || stamped !== lock) {
  const npmCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (!fs.existsSync(npmCli)) die("npm was not found next to node.exe. Run `npm install` once in this folder.");
  if (await run("Installing packages…", npmCli, ["install", "--no-audit", "--no-fund"])) die("npm install failed.");
  fs.writeFileSync(lockStamp, lock);
}
if (!fs.existsSync("public/ffmpeg/mt")) await run("Copying the ffmpeg core…", "scripts/copy-ffmpeg-core.mjs", []);

// --- build: only when a source file is newer than the last build.
const built = fs.statSync(path.join(DIST, "BUILD_ID"), { throwIfNoEntry: false })?.mtimeMs ?? 0;
if (Math.max(...["src", "package.json", "next.config.ts", "CHANGELOG.md"].map(newest)) > built) {
  fs.rmSync(path.join(DIST, "BUILD_ID"), { force: true }); // an aborted build must not count as done
  if (await run("Building (about a minute)…", "node_modules/next/dist/bin/next", ["build"])) die("The build failed.");
}

// --- hand the port over to the real server.
await new Promise((ok) => {
  splash.close(ok);
  splash.closeAllConnections();
});
say("Starting server…");
const out = detach ? fs.openSync(LOG, "a") : "inherit";
const server = spawn(process.execPath, ["server.mjs", "--prod"], { env, detached: detach, windowsHide: true, stdio: ["ignore", out, out] });
server.on("exit", (code) => die(`The server stopped (code ${code}).`));
if (detach) {
  for (let i = 0; i < 60 && (await probe()) !== "kroma"; i++) await sleep(500);
  if ((await probe()) !== "kroma") {
    server.removeAllListeners("exit");
    server.kill();
    die("The server did not start in time.");
  }
  fs.writeFileSync(PID, String(server.pid));
  say(`Running in the background: ${url}`);
  server.removeAllListeners("exit");
  server.unref(); // it outlives this script
}
