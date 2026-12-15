import fs from "node:fs";
import { Readable } from "node:stream";
import { getShare, json, parseRange, shareGuard } from "@/server/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Only media types render inline; anything else is forced to download. */
const INLINE = /^(image\/(jpeg|png|webp|heic|heif|avif)|video\/(mp4|quicktime))$/;

/** Phone ← the exported bytes. Range requests are required for <video> on iOS. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = shareGuard(req);
  if (denied) return denied;
  const f = getShare((await ctx.params).id);
  if (!f) return json({ error: "Not found" }, 404);

  const inline = INLINE.test(f.mime) && new URL(req.url).searchParams.get("dl") !== "1";
  const headers: Record<string, string> = {
    "content-type": INLINE.test(f.mime) ? f.mime : "application/octet-stream",
    "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  };
  const range = parseRange(req.headers.get("range"), f.size);
  if (range === "bad") return new Response(null, { status: 416, headers: { "content-range": `bytes */${f.size}` } });
  const { start, end } = range ?? { start: 0, end: f.size - 1 };
  headers["content-length"] = String(end - start + 1);
  if (range) headers["content-range"] = `bytes ${start}-${end}/${f.size}`;
  const body = Readable.toWeb(fs.createReadStream(f.path, { start, end })) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, { status: range ? 206 : 200, headers });
}
