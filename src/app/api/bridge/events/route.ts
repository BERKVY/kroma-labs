import { bridge, desktopGuard, type BridgeEvent } from "@/server/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Desktop studio ← Server-Sent Events: upload progress + "file ready". Loopback only. */
export async function GET(req: Request) {
  const denied = desktopGuard(req);
  if (denied) return denied;
  const b = bridge();
  const enc = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (e: BridgeEvent | { type: "ready" }) => {
        try {
          controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          cleanup();
        }
      };
      send({ type: "ready" });
      // Replay anything that landed while no studio tab was listening.
      for (const f of b.ready.values()) send({ type: "file", id: f.id, name: f.name, size: f.size, mime: f.mime });
      b.listeners.add(send);
      const beat = setInterval(() => {
        try {
          controller.enqueue(enc.encode(`: beat\n\n`));
        } catch {
          cleanup();
        }
      }, 15000);
      cleanup = () => {
        clearInterval(beat);
        b.listeners.delete(send);
      };
      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
