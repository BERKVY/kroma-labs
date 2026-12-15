import { BridgeError, createShare, desktopGuard, json, sanitizeName } from "@/server/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Desktop studio → "offer this export to the phone". Raw body, streamed to disk. Loopback only. */
export async function POST(req: Request) {
  const denied = desktopGuard(req);
  if (denied) return denied;
  if (!req.body) return json({ error: "Empty file" }, 400);
  try {
    const name = sanitizeName(req.headers.get("x-kroma-name") ?? "");
    const mime = (req.headers.get("x-kroma-mime") || "application/octet-stream").slice(0, 100);
    const { id, size } = await createShare(name, mime, req.body);
    return json({ id, size });
  } catch (err) {
    if (err instanceof BridgeError) return json({ error: err.message }, err.status);
    return json({ error: "Could not stage the file" }, 500);
  }
}
