import { bridge, desktopGuard, json, lanAddresses, rotateToken } from "@/server/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Desktop studio → session token + LAN addresses for the QR code. Loopback only. */
export async function GET(req: Request) {
  const denied = desktopGuard(req);
  if (denied) return denied;
  const b = bridge();
  return json({
    token: b.token,
    port: Number(process.env.KROMA_PORT || 3000),
    addresses: lanAddresses(),
    pending: [...b.ready.values()].map(({ id, name, size, mime }) => ({ id, name, size, mime })),
  });
}

/** Rotate the session token — invalidates every QR code already scanned. */
export async function POST(req: Request) {
  const denied = desktopGuard(req);
  if (denied) return denied;
  return json({ token: rotateToken() });
}
