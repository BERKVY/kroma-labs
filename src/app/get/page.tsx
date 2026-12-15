import type { Metadata, Viewport } from "next";
import { GetClient } from "./GetClient";

// Static page; the share id / P2P key is read in the browser only.
export const metadata: Metadata = {
  title: "KROMA // Get",
  description: "Save an export from KROMA // LABS to this phone.",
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

export default function GetPage() {
  return <GetClient />;
}
