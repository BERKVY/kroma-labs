// KROMA // LABS — custom Next.js server.
//
// Binds to 0.0.0.0 so phones on the same Wi-Fi can reach the /drop page, and
// stamps every request with the *socket* peer address (x-kroma-remote). The
// LAN bridge uses that header — which clients cannot spoof, we overwrite it —
// to keep token issuing and file retrieval loopback-only.
//
//   node server.mjs           → dev (HMR)
//   node server.mjs --prod    → production (run `npm run build` first)
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import next from "next";

const prod = process.argv.includes("--prod");
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "0.0.0.0";
process.env.KROMA_PORT = String(port);
process.env.KROMA_SERVER = "1";
if (prod) process.env.NODE_ENV = "production";

if (prod && !fs.existsSync(path.join(process.env.KROMA_DIST_DIR || ".next", "server", "app", "api"))) {
  console.error("\n  ✖ No server build found (the last build was static, or there is none). Run `npm run build` first.\n");
  process.exit(1);
}

const app = next({ dev: !prod, hostname: "localhost", port });
const handle = app.getRequestHandler();
await app.prepare();

createServer((req, res) => {
  req.headers["x-kroma-remote"] = req.socket.remoteAddress ?? "";
  handle(req, res);
}).listen(port, host, () => {
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i.address);
  console.log(`\n  KROMA // LABS ${prod ? "(production)" : "(dev)"}`);
  console.log(`  ▸ Studio   http://localhost:${port}`);
  for (const ip of lan) console.log(`  ▸ LAN      http://${ip}:${port}   (open "Device Hub" for the QR)`);
  console.log("");
});
