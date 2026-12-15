/**
 * ffmpeg.wasm delivery encoder (single-threaded core, self-hosted in /public/ffmpeg).
 *
 * HandBrake-style plan (see deliveryProfiles.ts): exact 9:16 frame or
 * aspect-fit short edge, fps cap (120 → 60 clean decimation), H.264 High or
 * HEVC Main, CRF + VBV ceiling or ABR for an exact target MB, yuv420p,
 * BT.709-tagged, +faststart. The live WebGL colour grade is baked into a 33³ LUT and applied
 * with `lut3d`, so the encoded file matches what you graded on screen.
 */
import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { abrKbps, type VideoCodec } from "./deliveryProfiles";

let instance: FFmpeg | null = null;
let loading: Promise<FFmpeg> | null = null;

export interface VideoProbe {
  fps?: number;
  width?: number;
  height?: number;
  codec?: string;
  durationSec?: number;
  hdr: boolean;
}

export async function loadFFmpeg(onLog?: (line: string) => void): Promise<FFmpeg> {
  if (instance) return instance;
  if (loading) return loading;
  loading = (async () => {
    const { FFmpeg } = await import("@ffmpeg/ffmpeg");
    const ff = new FFmpeg();
    if (onLog) ff.on("log", ({ message }) => onLog(message));
    const base = `${window.location.origin}/ffmpeg`;
    try {
      await ff.load({ coreURL: `${base}/umd/ffmpeg-core.js`, wasmURL: `${base}/umd/ffmpeg-core.wasm` });
    } catch {
      await ff.load({ coreURL: `${base}/esm/ffmpeg-core.js`, wasmURL: `${base}/esm/ffmpeg-core.wasm` });
    }
    instance = ff;
    return ff;
  })();
  try {
    return await loading;
  } finally {
    loading = null;
  }
}

export function parseProbe(log: string): VideoProbe {
  const fps = log.match(/(\d+(?:\.\d+)?) fps/);
  const tbr = log.match(/(\d+(?:\.\d+)?) tbr/);
  const dims = log.match(/Video: ([a-z0-9]+)[^\n]*?, (\d{2,5})x(\d{2,5})/i);
  const dur = log.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  return {
    fps: fps ? +fps[1] : tbr ? +tbr[1] : undefined,
    codec: dims?.[1],
    width: dims ? +dims[2] : undefined,
    height: dims ? +dims[3] : undefined,
    durationSec: dur ? +dur[1] * 3600 + +dur[2] * 60 + +dur[3] : undefined,
    hdr: /arib-std-b67|smpte2084|bt2020/i.test(log),
  };
}

export interface VideoExportOptions {
  lutCube?: string;
  sanitize: boolean;
  sharpen: number; // 0..150 from grade
  vignette: number; // -100..100
  grain: number; // 0..100
  /** Exact delivery frame + fill strategy (Story / Reels / TikTok). Omit to aspect-fit. */
  frame?: { w: number; h: number; mode: "ambient" | "matte" | "crop" };
  /** Aspect-fit short edge when no frame (null = keep original size). Default 1080. */
  shortEdge?: number | null;
  /** Frame-rate ceiling (null = source cadence, still ≤60 for >61 fps sources). */
  fpsCap?: number | null;
  codec?: VideoCodec;
  crf?: number;
  maxrateMbps?: number;
  /** Exact-size mode: ABR bitrate computed from this and the probed duration. */
  targetMB?: number | null;
  onProgress?: (ratio: number, label: string) => void;
  onLog?: (line: string) => void;
}

export interface VideoExportResult {
  blob: Blob;
  probe: VideoProbe;
  args: string[];
  /** Human-readable encode settings actually used. */
  summary: string;
}

export async function exportVideo(file: File, o: VideoExportOptions): Promise<VideoExportResult> {
  o.onProgress?.(0, "Loading ffmpeg.wasm core…");
  const ff = await loadFFmpeg();
  const { fetchFile } = await import("@ffmpeg/util");
  const ext = (file.name.split(".").pop() || "mp4").toLowerCase();
  const input = `input.${ext}`;
  await ff.writeFile(input, await fetchFile(file));

  // Probe: ffmpeg prints stream info to the log even when no output is given.
  let probeLog = "";
  const collect = ({ message }: { message: string }) => {
    probeLog += message + "\n";
    o.onLog?.(message);
  };
  ff.on("log", collect);
  await ff.exec(["-hide_banner", "-i", input]).catch(() => 0);
  ff.off("log", collect);
  const probe = parseProbe(probeLog);

  const graph = buildVideoGraph(probe, o.frame, o);
  if (o.lutCube) await ff.writeFile("grade.cube", new TextEncoder().encode(o.lutCube));

  const codec = o.codec ?? "h264";
  const crf = o.crf ?? 18;
  const outH = o.frame?.h ?? Math.min(probe.width ?? 1920, probe.height ?? 1080);
  const big = Math.min(o.frame?.w ?? Infinity, o.frame?.h ?? Infinity, o.shortEdge ?? outH) > 1440 || (o.shortEdge === null && outH > 1440);
  const maxrate = Math.round((o.maxrateMbps ?? (big ? 50 : 20)) * 1000);
  const abr = abrKbps(o.targetMB, probe.durationSec);
  const rate = abr
    ? ["-b:v", `${abr}k`, "-maxrate", `${Math.round(abr * 1.5)}k`, "-bufsize", `${abr * 2}k`]
    : ["-crf", String(crf), "-maxrate", `${maxrate}k`, "-bufsize", `${maxrate * 2}k`];
  const level = codec === "hevc" ? (big ? "5.1" : "4.1") : big ? "5.2" : "4.2";
  const enc =
    codec === "hevc"
      ? ["-c:v", "libx265", "-tag:v", "hvc1", "-profile:v", "main", "-preset", "fast", "-x265-params", `level-idc=${level}:pools=none:frame-threads=1:wpp=0:lookahead-slices=0:log-level=error`]
      : ["-c:v", "libx264", "-profile:v", "high", "-level:v", level, "-preset", "fast"];
  const summary = `${codec === "hevc" ? "HEVC Main" : "H.264 High"}@${level} · ${abr ? `${(abr / 1000).toFixed(1)} Mb/s ABR (target ${o.targetMB} MB)` : `CRF ${crf} · VBV ≤${maxrate / 1000} Mb/s`} · yuv420p · BT.709`;

  const args = [
    "-hide_banner",
    "-i", input,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-vf", graph,
    ...enc,
    ...rate,
    "-pix_fmt", "yuv420p",
    "-color_primaries", "bt709",
    "-color_trc", "bt709",
    "-colorspace", "bt709",
    "-color_range", "tv",
    "-c:a", "aac",
    "-b:a", "192k",
    "-movflags", "+faststart",
    ...(o.sanitize ? ["-map_metadata", "-1", "-map_chapters", "-1"] : []),
    "output.mp4",
  ];

  const onProgress = ({ progress }: { progress: number }) =>
    o.onProgress?.(Math.max(0, Math.min(1, progress)), `Encoding ${codec === "hevc" ? "HEVC" : "H.264"} · ${abr ? "ABR" : `CRF ${crf}`}`);
  const onLog = ({ message }: { message: string }) => o.onLog?.(message);
  ff.on("progress", onProgress);
  ff.on("log", onLog);
  try {
    const code = await ff.exec(args);
    if (code !== 0) throw new Error(`ffmpeg exited with code ${code}`);
    const data = (await ff.readFile("output.mp4")) as Uint8Array;
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    return { blob: new Blob([copy.buffer], { type: "video/mp4" }), probe, args, summary };
  } finally {
    ff.off("progress", onProgress);
    ff.off("log", onLog);
    for (const f of [input, "output.mp4", "grade.cube"]) await ff.deleteFile(f).catch(() => 0);
  }
}

/**
 * Filtergraph: cadence → geometry (fit / crop / ambient blur / matte) →
 * baked grade (lut3d) → optics → BT.709 limited-range 4:2:0.
 */
export function buildVideoGraph(
  probe: VideoProbe,
  frame: VideoExportOptions["frame"],
  o: Pick<VideoExportOptions, "lutCube" | "sharpen" | "vignette" | "grain" | "fpsCap" | "shortEdge">,
): string {
  const pre: string[] = [];
  // Cadence: a cap never up-samples (30 fps stays 30 under a 60 cap).
  const cap = o.fpsCap ?? 60;
  if (probe.fps && probe.fps > cap + 1) {
    // NTSC-family sources (119.88 / 59.94) decimate to the matching 1001 rate: no judder.
    const ntsc = Math.abs(probe.fps - Math.round(probe.fps)) > 0.05; // 119.88, 59.94, 29.97
    pre.push(ntsc ? `fps=${cap * 1000}/1001` : `fps=${cap}`);
  } else if (!probe.fps && o.fpsCap) {
    pre.push(`fps=${o.fpsCap}`);
  }
  if (o.lutCube) pre.push("lut3d=file=grade.cube:interp=tetrahedral");

  let geometry: string;
  const srcAspect = probe.width && probe.height ? probe.width / probe.height : undefined;
  const sameAspect = frame && srcAspect ? Math.abs(srcAspect - frame.w / frame.h) / (frame.w / frame.h) < 0.015 : false;
  if (!frame) {
    const e = o.shortEdge === undefined ? 1080 : o.shortEdge;
    geometry = e
      ? `scale='if(gt(iw,ih),-2,min(${e},iw))':'if(gt(iw,ih),min(${e},ih),-2)':flags=lanczos`
      : "scale=trunc(iw/2)*2:trunc(ih/2)*2";
  } else if (frame.mode === "crop" || sameAspect) {
    geometry = `scale=${frame.w}:${frame.h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${frame.w}:${frame.h},setsar=1`;
  } else if (frame.mode === "ambient") {
    geometry =
      `split[a][b];` +
      `[a]scale=${frame.w}:${frame.h}:force_original_aspect_ratio=increase,crop=${frame.w}:${frame.h},boxblur=40:3,eq=brightness=-0.07:saturation=1.15[bg];` +
      `[b]scale=${frame.w}:${frame.h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[fg];` +
      `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1`;
  } else {
    const iw = Math.round(frame.w * 0.85);
    const ih = Math.round(frame.h * 0.85);
    geometry = `scale=${iw}:${ih}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,pad=${frame.w}:${frame.h}:(ow-iw)/2:(oh-ih)/2:color=0x0D0D0F,setsar=1`;
  }

  const post: string[] = [];
  if (o.sharpen > 0) post.push(`unsharp=5:5:${(0.3 + (o.sharpen / 150) * 1.0).toFixed(2)}:5:5:0`);
  if (o.vignette < 0) post.push(`vignette=angle=${(0.25 + (-o.vignette / 100) * 0.5).toFixed(2)}`);
  if (o.grain > 0) post.push(`noise=c0s=${Math.round(o.grain / 6)}:c0f=t+u`);
  post.push("scale=out_color_matrix=bt709:out_range=tv", "format=yuv420p");

  return [...pre, geometry, ...post].join(",");
}

export function terminateFFmpeg() {
  instance?.terminate();
  instance = null;
}
