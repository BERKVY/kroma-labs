/**
 * ffmpeg.wasm delivery encoder (cores self-hosted in /public/ffmpeg).
 *
 * HandBrake-style plan (see deliveryProfiles.ts): exact 9:16 frame or
 * aspect-fit short edge, fps cap or strict 60 fps CFR, CRF + VBV ceiling or ABR
 * for an exact target MB, +faststart. Three picture paths:
 *   SDR → SDR  the WebGL grade as a 33³ LUT → H.264 High / HEVC Main, BT.709
 *   HDR → SDR  grade + tone-map in one 65³ LUT (hdr.ts) → same encoders
 *   HDR → HLG  grade + gain re-expansion in one 65³ LUT → HEVC Main10, BT.2020;
 *              every filter in that graph runs at 10 bits or more
 */
import { parseCube, writeCube, type CubeLut } from "./cubeLut";
import { abrKbps, type VideoCodec } from "./deliveryProfiles";
import { loadCore, mtAvailable, readBlob, releaseCore, runFFmpeg, threadBudget, type ThreadBudget } from "./ffmpegCore";
import { bakeHdrCube, srgbToHlg, type HdrTransfer } from "./hdr";
import { probeMp4 } from "./mp4Probe";

export { loadFFmpeg, mtAvailable, terminateFFmpeg } from "./ffmpegCore";

export interface VideoProbe {
  fps?: number;
  /** Display size: rotation metadata is already applied. */
  width?: number;
  height?: number;
  codec?: string;
  durationSec?: number;
  hdr: boolean;
  transfer?: HdrTransfer;
  /** ffmpeg names as printed: "bt709", "bt2020nc", "smpte170m"… */
  matrix?: string;
  range?: "tv" | "pc";
}

export function parseProbe(log: string): VideoProbe {
  const video = log.match(/Stream #[^\n]*?Video: [^\n]*/)?.[0] ?? "";
  const fps = video.match(/(\d+(?:\.\d+)?) fps/);
  const tbr = video.match(/(\d+(?:\.\d+)?) tbr/);
  const dims = video.match(/Video: ([a-z0-9]+)[^\n]*?, (\d{2,5})x(\d{2,5})/i);
  const dur = log.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  // "yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67)" or "yuv420p(pc, bt709)"
  const tags = video.match(/, yuv[a-z0-9]+\(([^)]*)\)/)?.[1].split(/,\s*/) ?? [];
  const matrix = tags.map((t) => t.split("/")[0]).find((t) => /^(bt|smpte|fcc|gbr)/.test(t));
  // Phones store portrait clips as landscape + a display matrix; ffmpeg auto-rotates them.
  const turn = Math.abs(Number(log.match(/rotation of (-?\d+(?:\.\d+)?) degrees/)?.[1] ?? 0)) % 180;
  const swap = turn > 45 && turn < 135;
  return {
    fps: fps ? +fps[1] : tbr ? +tbr[1] : undefined,
    codec: dims?.[1],
    width: dims ? +dims[swap ? 3 : 2] : undefined,
    height: dims ? +dims[swap ? 2 : 3] : undefined,
    durationSec: dur ? +dur[1] * 3600 + +dur[2] * 60 + +dur[3] : undefined,
    hdr: /arib-std-b67|smpte2084|bt2020/i.test(video),
    transfer: /arib-std-b67/.test(video) ? "hlg" : /smpte2084/.test(video) ? "pq" : undefined,
    matrix,
    range: tags.includes("pc") ? "pc" : tags.includes("tv") ? "tv" : undefined,
  };
}

export interface VideoExportOptions {
  /** Baked grade, sRGB-encoded in and out, for SDR and HDR sources alike. */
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
  /** Set for HLG / PQ sources: what comes in, and what to deliver. */
  hdr?: { input: HdrTransfer; output: "hlg" | "sdr" };
  /** Strict 60 fps CFR (also up from 24/30), closed 1 s GOP, AAC 320k 48 kHz stereo. */
  cfr60?: boolean;
  /** Compensates the platform's downscale: ~0.6 px luma unsharp at 18 %. */
  outputSharpen?: boolean;
  /** Anti-banding: ±1.5 % luma micro-grain + dark-biased adaptive quantisation. */
  dither?: boolean;
  onProgress?: (ratio: number, label: string) => void;
  onLog?: (line: string) => void;
}

export interface VideoExportResult {
  blob: Blob;
  probe: VideoProbe;
  args: string[];
  /** Human-readable encode settings actually used. */
  summary: string;
  /** Read back from the finished file. */
  width: number;
  height: number;
  fps?: number;
  hdr?: "hlg";
}

export async function exportVideo(file: File, options: VideoExportOptions): Promise<VideoExportResult> {
  let o = options;
  const codec: VideoCodec = o.hdr?.output === "hlg" ? "hevc" : (o.codec ?? "h264");
  const needMt = () => {
    if (codec === "hevc" && !mtAvailable())
      throw new Error("HEVC / 10-bit HDR export needs the multi-threaded encoder, which this browser or page doesn't allow (no cross-origin isolation). Pick an SDR H.264 export.");
  };
  needMt();
  o.onProgress?.(0, "Loading ffmpeg.wasm core…");
  const { ff, mt } = await loadCore(o.onLog);
  needMt(); // the MT core may have just failed to load
  const threads = threadBudget(mt);

  const ext = (file.name.split(".").pop() || "mp4").toLowerCase();
  const input = `input.${ext}`;
  const temp = [input, "output.mp4"];
  try {
    await ff.writeFile(input, new Uint8Array(await file.arrayBuffer()));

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
    // Containers mp4Probe can't read (MKV, tags only in the bitstream): still tone-map.
    if (!o.hdr && probe.transfer) o = { ...o, hdr: { input: probe.transfer, output: "sdr" } };

    const cube = bakeCube(o);
    const { graph, assets } = buildVideoGraph(probe, { ...o, lutCube: cube });
    if (cube) {
      temp.push("grade.cube");
      await ff.writeFile("grade.cube", new TextEncoder().encode(cube));
    }
    for (const a of assets) {
      temp.push(a.name);
      await ff.writeFile(a.name, a.data);
    }

    const enc = encoderArgs(probe, o, codec, threads);
    const args = [
      "-hide_banner",
      ...(threads ? ["-threads", String(threads.decode), "-filter_complex_threads", String(threads.filter)] : []),
      "-i", input,
      ...assets.flatMap((a) => [...a.args, "-i", a.name]),
      "-filter_complex", graph,
      "-map", "[out]",
      "-map", "0:a:0?",
      ...enc.args,
      ...(o.sanitize ? ["-map_metadata", "-1", "-map_chapters", "-1"] : []),
      "-movflags", "+faststart",
      "output.mp4",
    ];
    await runFFmpeg(ff, args, { onLog: o.onLog, onProgress: (r) => o.onProgress?.(r, enc.label) });

    const blob = await readBlob(ff, "output.mp4", "video/mp4");
    const made = await probeMp4(blob);
    const hlg = o.hdr?.output === "hlg";
    if (hlg && !(made?.transfer === "hlg" && made.bitDepth === 10)) throw new Error("The encoder did not produce a tagged 10-bit HLG file");
    return {
      blob,
      probe,
      args,
      summary: enc.summary,
      width: made?.width ?? o.frame?.w ?? 0,
      height: made?.height ?? o.frame?.h ?? 0,
      fps: made?.fps,
      hdr: hlg ? "hlg" : undefined,
    };
  } finally {
    await releaseCore(ff, mt, temp);
  }
}

/** The one LUT the graph needs; none when it would be an identity (4K runs ~2× faster without). */
function bakeCube(o: VideoExportOptions): string | undefined {
  const grade = o.lutCube ? parseCube(o.lutCube) : undefined;
  const neutral = !grade || isNeutral(grade);
  if (!o.hdr) return neutral ? undefined : o.lutCube;
  if (neutral && o.hdr.input === o.hdr.output) return undefined;
  return writeCube(bakeHdrCube({ ...o.hdr, grade: neutral ? undefined : grade }));
}

/** Within half a 8-bit code of the identity (the GPU bake is half-float). */
function isNeutral(lut: CubeLut): boolean {
  const n = lut.size;
  for (let i = 0; i < lut.data.length; i++) {
    const node = Math.floor(i / 3);
    const v = [node % n, Math.floor(node / n) % n, Math.floor(node / (n * n))][i % 3] / (n - 1);
    if (Math.abs(lut.data[i] - v) > 0.002) return false;
  }
  return true;
}

// -------------------------------------------------------------- encoder --
function encoderArgs(probe: VideoProbe, o: VideoExportOptions, codec: VideoCodec, threads: ThreadBudget | null) {
  const hlg = o.hdr?.output === "hlg";
  const short = o.frame ? Math.min(o.frame.w, o.frame.h) : Math.min(o.shortEdge ?? Infinity, probe.width ?? 1920, probe.height ?? 1080);
  const big = short > 1440;
  const crf = o.crf ?? 18;
  const maxrate = Math.round((o.maxrateMbps ?? (big ? 50 : 20)) * 1000);
  const audioKbps = o.cfr60 ? 320 : 192;
  const abr = abrKbps(o.targetMB, probe.durationSec, audioKbps);
  const rate = abr
    ? ["-b:v", `${abr}k`, "-maxrate", `${Math.round(abr * 1.5)}k`, "-bufsize", `${abr * 2}k`]
    : ["-crf", String(crf), "-maxrate", `${maxrate}k`, "-bufsize", `${maxrate * 2}k`];
  const [primaries, trc, matrix] = hlg ? ["bt2020", "arib-std-b67", "bt2020nc"] : ["bt709", "bt709", "bt709"];
  const pixFmt = hlg ? "yuv420p10le" : "yuv420p";
  let video: string[];
  let name: string;

  if (codec === "hevc") {
    // Lean settings keep 4K 10-bit inside the 2 GB heap; `ultrafast` turns AQ off, so set it.
    const lean = big ? "rc-lookahead=5:bframes=0:ref=1" : `rc-lookahead=${short > 1080 ? 8 : 10}:bframes=2:ref=2`;
    const x265 = [
      `colorprim=${primaries}:transfer=${trc}:colormatrix=${matrix}:range=limited`, // -color_* flags alone can get lost
      `pools=${threads?.encode ?? 1}:frame-threads=1`, // more frame threads exhaust the pthread pool
      lean,
      `aq-mode=${o.dither ? 3 : 2}`,
      ...(o.cfr60 ? ["keyint=60:min-keyint=60:scenecut=0:open-gop=0"] : []),
      "log-level=warning",
    ].join(":");
    video = ["-c:v", "libx265", "-tag:v", "hvc1", "-profile:v", hlg ? "main10" : "main", "-preset", "ultrafast", "-x265-params", x265];
    name = hlg ? "HEVC Main10" : "HEVC Main";
  } else {
    const level = big ? "5.2" : short > 1088 ? "5.1" : "4.2";
    video = [
      "-c:v", "libx264", "-profile:v", "high", "-level:v", level, "-preset", "fast",
      ...(threads ? ["-threads:v", String(threads.encode)] : []),
      ...(big ? ["-rc-lookahead", "10", "-bf", "2", "-refs", "2"] : []), // 4K frames × lookahead overflow the heap
      ...(o.dither ? ["-aq-mode", "3"] : []),
      ...(o.cfr60 ? ["-g", "60", "-keyint_min", "60", "-sc_threshold", "0", "-flags", "+cgop"] : []),
    ];
    name = `H.264 High@${level}`;
  }
  const args = [
    ...video,
    ...rate,
    "-pix_fmt", pixFmt,
    "-color_primaries", primaries,
    "-color_trc", trc,
    "-colorspace", matrix,
    "-color_range", "tv",
    ...(o.cfr60 ? ["-vsync", "cfr", "-r", "60"] : []),
    "-c:a", "aac",
    "-b:a", `${audioKbps}k`,
    ...(o.cfr60 ? ["-ar", "48000", "-ac", "2"] : []),
    ...(threads ? ["-threads:a", "1"] : []),
  ];
  const summary = [
    name,
    abr ? `${(abr / 1000).toFixed(1)} Mb/s ABR (target ${o.targetMB} MB)` : `CRF ${crf} · VBV ≤${maxrate / 1000} Mb/s`,
    ...(o.cfr60 ? ["60 fps CFR · GOP 60 · AAC 320k"] : []),
    pixFmt,
    hlg ? "HLG BT.2020" : o.hdr ? `${o.hdr.input.toUpperCase()} tone-mapped to BT.709` : "BT.709",
  ].join(" · ");
  return { args, summary, label: `Encoding ${name.split("@")[0]} · ${abr ? "ABR" : `CRF ${crf}`}` };
}

// ---------------------------------------------------------- filtergraph --
/** Raw single-frame helper inputs (film grain, vignette) for the 10-bit graph. */
interface GraphAsset {
  name: string;
  data: Uint8Array;
  args: string[];
}

const even = (v: number) => Math.round(v / 2) * 2;

/**
 * Filtergraph: cadence → geometry → baked grade (lut3d) → fill (ambient blur /
 * matte) → optics → limited-range 4:2:0. The LUT runs on whichever is smaller,
 * source or foreground, and all YUV⇄RGB matrices are explicit: ffmpeg assumes
 * BT.601 for untagged footage.
 */
export function buildVideoGraph(
  probe: VideoProbe,
  o: Pick<VideoExportOptions, "lutCube" | "sharpen" | "vignette" | "grain" | "fpsCap" | "shortEdge" | "frame" | "hdr" | "cfr60" | "outputSharpen" | "dither">,
): { graph: string; assets: GraphAsset[] } {
  const { frame } = o;
  const hlg = o.hdr?.output === "hlg";
  const yuv = hlg ? "yuv420p10le" : "yuv420p";
  const outMatrix = hlg ? "bt2020" : "bt709";
  const chain: string[] = [];

  // Cadence: a cap never up-samples (30 fps stays 30 under a 60 cap); the CFR lock does.
  // 24/30 fps clips repeat frames only after the costly scale + LUT.
  const cap = o.fpsCap ?? 60;
  const repeat = !!o.cfr60 && !!probe.fps && probe.fps < 59;
  if (o.cfr60) {
    if (!repeat) chain.push("fps=60");
  } else if (probe.fps && probe.fps > cap + 1) {
    // NTSC-family sources (119.88 / 59.94) decimate to the matching 1001 rate: no judder.
    const ntsc = Math.abs(probe.fps - Math.round(probe.fps)) > 0.05; // 119.88, 59.94, 29.97
    chain.push(ntsc ? `fps=${cap * 1000}/1001` : `fps=${cap}`);
  } else if (!probe.fps && o.fpsCap) chain.push(`fps=${o.fpsCap}`);

  // Geometry of the photographic pixels.
  const srcAspect = probe.width && probe.height ? probe.width / probe.height : undefined;
  const sameAspect = frame && srcAspect ? Math.abs(srcAspect - frame.w / frame.h) / (frame.w / frame.h) < 0.015 : false;
  const mode = !frame ? "fit" : sameAspect ? "crop" : frame.mode;
  let size: string;
  let srcPixels = (probe.width ?? 0) * (probe.height ?? 0);
  const cut: string[] = [];
  if (!frame && srcAspect) {
    const f = fitSize(probe, o.shortEdge);
    size = `${f.w}:${f.h}`;
  } else if (!frame) {
    const e = o.shortEdge === undefined ? 1080 : o.shortEdge;
    size = e ? `'if(gt(iw,ih),-2,min(${e},iw))':'if(gt(iw,ih),min(${e},ih),-2)'` : "trunc(iw/2)*2:trunc(ih/2)*2";
  } else if (mode === "crop" && srcAspect) {
    // Crop before scaling: a landscape clip would otherwise be upscaled 3× wider than the frame.
    const dst = frame.w / frame.h;
    const [w, h] = [probe.width!, probe.height!];
    const [cw, ch] = srcAspect > dst ? [even(h * dst), h] : [w, even(w / dst)];
    chain.push(`crop=${cw}:${ch}`);
    srcPixels = cw * ch;
    size = `${frame.w}:${frame.h}`;
  } else if (mode === "crop") {
    size = `${frame.w}:${frame.h}:force_original_aspect_ratio=increase`;
    cut.push(`crop=${frame.w}:${frame.h}`);
  } else {
    const k = mode === "matte" ? 0.85 : 1;
    size = `${even(frame.w * k)}:${even(frame.h * k)}:force_original_aspect_ratio=decrease:force_divisible_by=2`;
  }
  const flags = "flags=lanczos+accurate_rnd+full_chroma_int+full_chroma_inp";
  const same = flags.replace("lanczos", "bicubic"); // 1:1 format conversions only resample chroma
  const toRgb = `in_color_matrix=${inputMatrix(probe, o.hdr)}${probe.range ? `:in_range=${probe.range}` : ""}`;
  const toYuv = `out_color_matrix=${outMatrix}:out_range=tv`;
  const rgb = o.hdr ? "gbrp12le" : "gbrp";
  const lut = o.lutCube ? "lut3d=file=grade.cube:interp=tetrahedral" : "";
  const upscale = !!frame && mode !== "matte" && srcPixels > 0 && srcPixels < frame.w * (mode === "crop" ? frame.h : frame.w / srcAspect!) * 0.6;
  if (!lut) chain.push(`scale=${size}:${flags}:${toRgb}:${toYuv}`, ...cut);
  else if (upscale) chain.push(`scale=${same}:${toRgb}`, `format=${rgb}`, lut, `scale=${size}:${flags}:${toYuv}`, ...cut);
  else chain.push(`scale=${size}:${flags}:${toRgb}`, `format=${rgb}`, ...cut, lut, `scale=${same}:${toYuv}`);
  chain.push(`format=${yuv}`, "setsar=1");
  if (repeat) chain.push("fps=60"); // before the overlay, whose EOF would swallow the last repeats

  // Fill.
  if (frame && mode === "ambient") {
    // Blurred at 1/8 size: same look as a 40 px blur at 1080p, a fraction of the time.
    const sw = even(frame.w / 8), sh = even(frame.h / 8);
    const dim = hlg
      ? "lutyuv=y='64+(val-64)*(0.9-0.2*(val-64)/876)':u='512+(val-512)*0.9':v='512+(val-512)*0.9'" // dimmed below diffuse white; eq is 8-bit only
      : "eq=brightness=-0.07:saturation=1.15";
    chain.push(
      `split[a][b];` +
        `[a]scale=${sw}:${sh}:force_original_aspect_ratio=increase:flags=area:threads=1,crop=${sw}:${sh},boxblur=5:3,${dim},scale=${frame.w}:${frame.h}:flags=bicubic:threads=1,setsar=1[bg];` +
        `[bg][b]overlay=(W-w)/2:(H-h)/2:format=${hlg ? "yuv420p10" : "yuv420"}`,
    );
  } else if (frame && mode === "matte") {
    chain.push(`pad=${frame.w}:${frame.h}:(ow-iw)/2:(oh-ih)/2:color=${matteColour(hlg)}`);
  }

  // Optics. Order matters: sharpen before grain, or the grain gets sharpened too.
  if (o.sharpen > 0) chain.push(`unsharp=5:5:${(0.3 + (o.sharpen / 150) * 1.0).toFixed(2)}:5:5:0`);
  if (o.outputSharpen) chain.push("unsharp=3:3:0.18:3:3:0"); // 3×3 binomial ≈ 0.7 px sigma
  const angle = o.vignette < 0 ? 0.25 + (-o.vignette / 100) * 0.5 : 0;
  const assets: GraphAsset[] = [];
  let graph: string;
  if (!hlg) {
    if (angle) chain.push(`vignette=angle=${angle.toFixed(2)}`);
    if (o.grain > 0) chain.push(`noise=c0s=${Math.round(o.grain / 6)}:c0f=t+u`);
    if (o.dither) chain.push("noise=c0s=3:c0f=t"); // gaussian, sigma 1.7 codes
    graph = `[0:v:0]${chain.join(",")}`;
  } else {
    // `vignette` and `noise` are 8-bit only: do both with raw 10-bit frames made here.
    graph = `[0:v:0]${chain.join(",")}`;
    const { w, h } = frame ?? fitSize(probe, o.shortEdge);
    if (angle) {
      const i = assets.push({ name: "vignette.raw", data: vignetteMask(w, h, angle), args: rawArgs(w, h) });
      graph += `[v0];color=black:s=${w}x${h}:r=60,trim=end_frame=1,format=${yuv}[k];[v0][k][${i}:v]maskedmerge`;
    }
    if (o.grain > 0 || o.dither) {
      const amp = (o.dither ? 0.015 * 876 : 0) + (o.grain / 6) * 2.8; // ± peak, 10-bit codes
      const tw = w + GRAIN_PAD, th = h + GRAIN_PAD;
      const i = assets.push({ name: "grain.raw", data: grainTile(tw, th, amp), args: rawArgs(tw, th) });
      graph +=
        `[v1];[${i}:v]loop=loop=-1:size=1:start=0,setpts=N/(60*TB),crop=${w}:${h}:'random(0)*${GRAIN_PAD}':'random(1)*${GRAIN_PAD}'[g];` +
        `[v1][g]blend=c0_mode=grainmerge:c1_mode=normal:c2_mode=normal:shortest=1`;
    }
  }
  const tags = hlg ? "color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc" : "color_primaries=bt709:color_trc=bt709:colorspace=bt709";
  return { graph: `${graph},setparams=range=tv:${tags},format=${yuv}[out]`, assets };
}

/** swscale name of the source matrix. Untagged HD is BT.709 in practice (what browsers assume too). */
function inputMatrix(probe: VideoProbe, hdr: VideoExportOptions["hdr"]): string {
  if (hdr || probe.matrix?.startsWith("bt2020")) return "bt2020";
  if (probe.matrix === "bt709" || probe.matrix === "smpte170m" || probe.matrix === "smpte240m" || probe.matrix === "fcc") return probe.matrix;
  if (probe.matrix === "bt470bg") return "bt470";
  return Math.min(probe.width ?? 1080, probe.height ?? 1080) >= 720 ? "bt709" : "bt601";
}

function matteColour(hlg: boolean): string {
  const rgb = [0x0d, 0x0d, 0x0f].map((v) => v / 255) as [number, number, number];
  const hex = (hlg ? srgbToHlg(rgb) : rgb).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
  return `0x${hex}`;
}

function fitSize(probe: VideoProbe, shortEdge: number | null | undefined): { w: number; h: number } {
  const w = probe.width ?? 1920, h = probe.height ?? 1080;
  const e = shortEdge === undefined ? 1080 : shortEdge;
  const s = e ? Math.min(1, e / Math.min(w, h)) : 1;
  return { w: even(w * s), h: even(h * s) };
}

const rawArgs = (w: number, h: number) => ["-f", "rawvideo", "-pix_fmt", "yuv420p10le", "-video_size", `${w}x${h}`, "-framerate", "60"];
const GRAIN_PAD = 64;

/** Triangular-PDF luma noise around mid-code; a random crop per frame makes it move. */
function grainTile(w: number, h: number, amp: number): Uint8Array {
  const px = new Uint16Array((w * h * 3) / 2).fill(512);
  for (let i = 0, n = w * h; i < n; i++) px[i] = 512 + Math.round((Math.random() - Math.random()) * amp);
  return new Uint8Array(px.buffer);
}

/** Blend-to-black amount, same cos⁴ law as ffmpeg's `vignette`. */
function vignetteMask(w: number, h: number, angle: number): Uint8Array {
  const px = new Uint16Array((w * h * 3) / 2);
  const plane = (o: number, pw: number, ph: number) => {
    const max = Math.hypot(pw / 2, ph / 2);
    for (let y = 0; y < ph; y++)
      for (let x = 0; x < pw; x++) px[o + y * pw + x] = Math.round(1023 * (1 - Math.cos(angle * (Math.hypot(x - pw / 2, y - ph / 2) / max)) ** 4));
  };
  plane(0, w, h);
  plane(w * h, w / 2, h / 2);
  plane(w * h * 1.25, w / 2, h / 2);
  return new Uint8Array(px.buffer);
}
