import { emit, json, phoneGuard } from "@/server/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Phone → "I'm here" (validates the token and lights up the desktop hub). */
export async function POST(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? req.headers.get("x-kroma-token");
  const denied = phoneGuard(req, token);
  if (denied) return denied;
  const ua = req.headers.get("user-agent") ?? "";
  const device = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : "Browser";
  emit({ type: "hello", device });
  return json({ ok: true });
}
