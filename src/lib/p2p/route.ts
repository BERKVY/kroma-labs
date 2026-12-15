import type { DataConnection } from "peerjs";

/** "direct" = device to device. "relay" = via a TURN server (still end-to-end encrypted). */
export type Route = "direct" | "relay";

/** Which path did ICE pick? Null when the browser won't say. */
export async function routeOf(conn: DataConnection): Promise<Route | null> {
  try {
    const stats = await conn.peerConnection.getStats();
    let pairId: string | undefined;
    stats.forEach((s) => {
      if (s.type === "transport" && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId;
    });
    let pair: RTCIceCandidatePairStats | undefined;
    stats.forEach((s) => {
      if (s.type === "candidate-pair" && (pairId ? s.id === pairId : s.nominated && s.state === "succeeded")) pair = s;
    });
    if (!pair) return null;
    const ends = [stats.get(pair.localCandidateId), stats.get(pair.remoteCandidateId)];
    if (ends.some((c) => !c)) return null;
    return ends.some((c) => c.candidateType === "relay") ? "relay" : "direct";
  } catch {
    return null;
  }
}
