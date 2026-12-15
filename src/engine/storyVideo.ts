/**
 * Still → "music story" clip. Instagram only lets you add music to a photo by
 * turning it into video on its own encoder; delivering a finished 1080×1920
 * 60 fps H.264 file with a (silent) audio track keeps that encode ours.
 */
import { loadCore, readBlob, releaseCore, runFFmpeg, threadBudget } from "./ffmpegCore";

export interface StoryVideoOptions {
  /** Slow push-in, percent. 0 = static. */
  motion: 0 | 3;
  /** Default 6. */
  seconds?: number;
  /** Anti-banding: luma micro-grain + dark-biased adaptive quantisation. */
  dither?: boolean;
  onProgress?: (ratio: number, label: string) => void;
  onLog?: (line: string) => void;
}

export interface StoryVideoResult {
  blob: Blob;
  summary: string;
  args: string[];
  bytes: number;
  avgMbps: number;
}

const W = 1080;
const H = 1920;
const FPS = 60;

/** `still` must be a lossless 1080×1920 sRGB image (PNG). */
export async function renderStoryVideo(still: Blob, o: StoryVideoOptions): Promise<StoryVideoResult> {
  const frames = Math.round((o.seconds ?? 6) * FPS);
  o.onProgress?.(0, "Loading ffmpeg.wasm core…");
  const { ff, mt } = await loadCore(o.onLog);
  const threads = threadBudget(mt);
  const args = [
    "-hide_banner",
    ...(threads ? ["-threads", "1", "-filter_complex_threads", String(Math.max(threads.filter, threads.decode))] : []),
    "-framerate", String(FPS), "-i", "still.png",
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
    "-filter_complex", storyGraph(frames, o),
    "-map", "[out]",
    "-map", "1:a:0",
    "-frames:v", String(frames),
    "-t", String(frames / FPS),
    "-c:v", "libx264", "-profile:v", "high", "-level:v", "4.2", "-preset", "fast", "-crf", "16",
    ...(threads ? ["-threads:v", String(threads.encode)] : []),
    ...(o.dither ? ["-aq-mode", "3"] : []),
    "-g", String(FPS), "-keyint_min", String(FPS), "-sc_threshold", "0", "-flags", "+cgop",
    "-pix_fmt", "yuv420p",
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv",
    "-vsync", "cfr", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "320k", "-ar", "48000", "-ac", "2",
    ...(threads ? ["-threads:a", "1"] : []),
    "-map_metadata", "-1",
    "-movflags", "+faststart",
    "story.mp4",
  ];
  try {
    await ff.writeFile("still.png", new Uint8Array(await still.arrayBuffer()));
    // ffmpeg's own ratio is relative to the (endless) inputs, so count frames instead.
    await runFFmpeg(ff, args, {
      onLog: (line) => {
        o.onLog?.(line);
        const n = line.match(/frame=\s*(\d+)/);
        if (n) o.onProgress?.(Math.min(1, +n[1] / frames), "Encoding music story · CRF 16");
      },
    });
    const blob = await readBlob(ff, "story.mp4", "video/mp4");
    const avgMbps = (blob.size * 8) / (frames / FPS) / 1e6;
    return {
      blob,
      args,
      bytes: blob.size,
      avgMbps,
      summary: `${W}×${H} · ${frames / FPS} s · 60 fps CFR · H.264 High@4.2 CRF 16 · GOP 60 · BT.709 · silent AAC track · ${avgMbps.toFixed(1)} Mb/s${o.motion ? ` · ${o.motion}% push-in` : ""}`,
    };
  } finally {
    await releaseCore(ff, mt, ["still.png", "story.mp4"]);
  }
}

/**
 * The PNG is decoded and converted once, then looped. The push-in uses
 * `perspective`, which samples at 1/256 px with a cubic kernel; `zoompan`
 * snaps to whole pixels, visible as jitter in a move this slow.
 */
export function storyGraph(frames: number, o: Pick<StoryVideoOptions, "motion" | "dither">): string {
  const flags = "flags=lanczos+accurate_rnd+full_chroma_int+full_chroma_inp";
  const chain = [
    `scale=${W}:${H}:${flags}:out_color_matrix=bt709:out_range=tv`,
    "format=yuv420p",
    "setsar=1",
    `loop=loop=${frames - 1}:size=1:start=0`,
    `setpts=N/(${FPS}*TB)`,
  ];
  if (o.motion) {
    // Visible share of the frame: 1 → 1/(1+motion), eased in and out (`on` counts from 1).
    const inset = `(1-1/(1+${o.motion / 100}*(0.5-0.5*cos(PI*(on-1)/${frames - 1}))))/2`;
    const [l, r, t, b] = [`W*${inset}`, `W*(1-${inset})`, `H*${inset}`, `H*(1-${inset})`];
    chain.push(`perspective=x0='${l}':y0='${t}':x1='${r}':y1='${t}':x2='${l}':y2='${b}':x3='${r}':y3='${b}':interpolation=cubic:sense=source:eval=frame`);
  }
  if (o.dither) chain.push("noise=c0s=3:c0f=t");
  chain.push("setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709");
  return `[0:v:0]${chain.join(",")}[out]`;
}
