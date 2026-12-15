import type { Metadata, Viewport } from "next";
import { DropClient } from "./DropClient";

// Fully static: the token / P2P key is read in the browser only. The PWA manifest
// (LAN mode) is linked client-side because its start_url carries the session token.
export const metadata: Metadata = {
  title: "KROMA // Drop",
  description: "Send untouched originals from your phone to KROMA // LABS.",
  appleWebApp: { capable: true, title: "KROMA Drop", statusBarStyle: "black-translucent" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#09090B",
};

export default function DropPage() {
  return <DropClient />;
}
