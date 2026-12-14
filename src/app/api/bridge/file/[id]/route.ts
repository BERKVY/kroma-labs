import fs from "node:fs";
import { Readable } from "node:stream";
import { desktopGuard, json, removeReady, takeReady } from "@/server/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Desktop studio ← the original bytes, verbatim. Loopback only. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = desktopGuard(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  const f = takeReady(id);
  if (!f) return json({ error: "Not found" }, 404);
  const body = Readable.toWeb(fs.createReadStream(f.path)) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, {
    headers: {
      "content-type": f.mime || "application/octet-stream",
      "content-length": String(f.size),
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/** Desktop studio → "imported, you can delete the temp copy". */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = desktopGuard(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  return json({ removed: removeReady(id) });
}
