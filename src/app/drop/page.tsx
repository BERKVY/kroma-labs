import type { Metadata, Viewport } from "next";
import { DropClient } from "./DropClient";

export const dynamic = "force-dynamic";

const TOKEN = /^[a-f0-9]{32}$/;

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const raw = (await searchParams).token;
  const token = typeof raw === "string" && TOKEN.test(raw) ? raw : null;
  return {
    title: "KROMA // Drop",
    description: "Send untouched originals to KROMA // LABS over your local Wi-Fi.",
    manifest: token ? `/api/bridge/manifest?token=${token}` : "/api/bridge/manifest",
    appleWebApp: { capable: true, title: "KROMA Drop", statusBarStyle: "black-translucent" },
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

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
