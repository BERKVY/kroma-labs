import { desktopGuard, getShare, json, removeShare, shareGuard } from "@/server/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Phone → what is behind this QR code? */
export async function GET(req: Request, ctx: Ctx) {
  const denied = shareGuard(req);
  if (denied) return denied;
  const f = getShare((await ctx.params).id);
  if (!f) return json({ error: "This link has expired — create a new QR code on the desktop." }, 404);
  return json({ name: f.name, mime: f.mime, size: f.size });
}

/** Desktop closed the dialog: the link dies with it. */
export async function DELETE(req: Request, ctx: Ctx) {
  const denied = desktopGuard(req);
  if (denied) return denied;
  return json({ removed: removeShare((await ctx.params).id) });
}
