import { tokenOk } from "@/server/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PWA manifest for the phone /drop page — keeps the session token in start_url
 *  so "Add to Home Screen" reopens straight into the bridge. */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token");
  const start = tokenOk(token) ? `/drop?token=${token}` : "/drop";
  return new Response(
    JSON.stringify({
      name: "KROMA // Drop",
      short_name: "KROMA Drop",
      description: "Send untouched originals from your phone to KROMA // LABS over Wi-Fi.",
      start_url: start,
      scope: "/drop",
      display: "standalone",
      background_color: "#09090B",
      theme_color: "#09090B",
      icons: [{ src: "/drop-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
    }),
    { headers: { "content-type": "application/manifest+json", "cache-control": "no-store" } },
  );
}
