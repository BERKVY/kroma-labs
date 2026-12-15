import { ImageResponse } from "next/og";

export const dynamic = "force-static"; // also emitted by the static export
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** iOS "Add to Home Screen" icon for the /drop bridge (iOS ignores SVG icons). */
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#09090B",
          color: "#E4E4E7",
          fontSize: 64,
          fontWeight: 700,
          letterSpacing: 4,
        }}
      >
        K<span style={{ color: "#F59E0B", marginLeft: 6 }}>{"//"}</span>
      </div>
    ),
    size,
  );
}
