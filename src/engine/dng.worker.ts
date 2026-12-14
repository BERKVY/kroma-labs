/// <reference lib="webworker" />
import { decodeLinearDng, RawUnsupported } from "./dngRaw";

self.onmessage = (e: MessageEvent<{ buf: ArrayBuffer; maxEdge: number; gamut: "p3" | "srgb" }>) => {
  try {
    const r = decodeLinearDng(e.data.buf, { maxEdge: e.data.maxEdge, gamut: e.data.gamut });
    (self as unknown as Worker).postMessage({ ok: true, result: r }, [r.rgba.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({
      ok: false,
      unsupported: err instanceof RawUnsupported,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
