import { appendChunk, BridgeError, CHUNK_BYTES, json, phoneGuard, sanitizeName } from "@/server/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Phone → one raw binary chunk. Headers carry the metadata so the body is the
 * untouched file bytes (no multipart, no base64, no re-encoding).
 */
export async function POST(req: Request) {
  const h = req.headers;
  const denied = phoneGuard(req, h.get("x-kroma-token"));
  if (denied) return denied;
  const declared = Number(h.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > CHUNK_BYTES + 1024) return json({ error: "Chunk too large" }, 413);
  try {
    const body = new Uint8Array(await req.arrayBuffer());
    if (body.byteLength > CHUNK_BYTES + 1024) return json({ error: "Chunk too large" }, 413);
    const res = await appendChunk(
      {
        id: h.get("x-kroma-id") ?? "",
        name: sanitizeName(h.get("x-kroma-name") ?? ""),
        mime: (h.get("x-kroma-mime") || "application/octet-stream").slice(0, 100),
        size: Number(h.get("x-kroma-size")),
        index: Number(h.get("x-kroma-index")),
        count: Number(h.get("x-kroma-count")),
      },
      body,
    );
    return json(res);
  } catch (err) {
    if (err instanceof BridgeError) return json({ error: err.message, expected: err.expected }, err.status);
    return json({ error: "Upload failed" }, 500);
  }
}
