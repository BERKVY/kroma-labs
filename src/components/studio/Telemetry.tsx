"use client";

import { MapPinOff, MapPin } from "lucide-react";
import { activeItem, useStudio } from "./store";
import { TextReveal } from "./motion/TextReveal";
import { formatBytes } from "@/engine/smartCompressor";

/** Camera telemetry readout (#13 masked line-by-line reveal). */
export function Telemetry() {
  const item = useStudio(activeItem);
  const sanitize = useStudio((s) => s.delivery.sanitize);
  if (!item) return null;
  const t = item.telemetry;
  const rows: [string, string | undefined][] = [
    ["Device", t?.device],
    ["Lens", t?.lens],
    ["Focal", t?.focal35 ? `${t.focal35} mm (35e)` : t?.focalLength ? `${t.focalLength.toFixed(1)} mm` : undefined],
    ["Aperture", t?.aperture ? `ƒ/${t.aperture.toFixed(2).replace(/0$/, "")}` : undefined],
    ["Shutter", t?.shutter],
    ["ISO", t?.iso ? String(t.iso) : undefined],
    ["Color", t?.colorSpace ? `${t.colorSpace}${t.wideGamut ? " → sRGB" : ""}` : "sRGB (assumed)"],
    ["Decoder", item.decoder],
    ["Source", `${item.width}×${item.height} · ${formatBytes(item.bytes)}`],
  ];
  const lines = rows
    .filter(([, v]) => v)
    .map(([k, v]) => (
      <span key={k} className="flex items-baseline justify-between gap-3 py-[3px]">
        <span className="text-muted-foreground">{k}</span>
        <span className="truncate text-right text-foreground">{v}</span>
      </span>
    ));
  if (t?.gps) {
    lines.push(
      <span key="gps" className="flex items-baseline justify-between gap-3 py-[3px]">
        <span className="text-muted-foreground">GPS</span>
        <span className={sanitize ? "flex items-center gap-1 text-accent-gold" : "flex items-center gap-1 text-foreground"}>
          {sanitize ? <MapPinOff className="size-3" /> : <MapPin className="size-3" />}
          {sanitize ? "will be stripped" : `${t.gps.lat.toFixed(3)}, ${t.gps.lon.toFixed(3)}`}
        </span>
      </span>,
    );
  }
  return <TextReveal revealKey={item.id} lines={lines} className="font-mono text-[11px] tabular-nums" />;
}
