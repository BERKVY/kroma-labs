"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Columns2,
  Film,
  Frame,
  GalleryHorizontalEnd,
  Grid3x3,
  Maximize,
  Pause,
  Play,
  ScanLine,
  Smartphone,
  Square,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { GradingEngine } from "@/engine/webglPipeline";
import { drawFallback, histogramFrom } from "@/engine/fallback2d";
import { brushMaskFor, gateParams, labEnabled, paintDab } from "./labs";
import { extractPalette } from "@/engine/canvasFill";
import { platformById } from "@/engine/smartCompressor";
import { cn } from "@/lib/utils";
import { activeItem, getEngine, isVideoEl, setEngine, store, useStudio, type StudioState } from "./store";
import { importFiles, loadLutFile } from "./actions";
import { GooeyFab } from "./motion/GooeyFab";
import { IconSwap } from "./motion/IconSwap";
import { NumberPop } from "./motion/NumberPop";
import { useShake } from "./motion/useShake";
import { SPRING } from "./motion/spring";
import { SocialMockup } from "./SocialMockup";

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

function setView(patch: Partial<StudioState["view"]>) {
  store.set((s) => ({ view: { ...s.view, ...patch } }));
}

export function CanvasViewport() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fallbackRef = useRef<HTMLCanvasElement>(null);
  const remounts = useRef(0);
  const [canvasKey, setCanvasKey] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const lutInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [box, setBox] = useState({ w: 0, h: 0 });

  const item = useStudio(activeItem);
  const anyDecoding = useStudio((s) => s.items.some((i) => i.status === "decoding"));
  const view = useStudio((s) => s.view);
  const mockupMode = useStudio((s) => s.mockup.mode);
  const engineError = useStudio((s) => s.engineError);
  const gpu = useStudio((s) => s.gpu);
  const brushMode = useStudio((s) => (labEnabled(s, "skinBrush") ? s.brush.mode : "off"));
  const brushSize = useStudio((s) => s.brush.size);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const invalidPulse = useStudio((s) => s.invalidPulse);
  const fillMode = useStudio((s) => s.delivery.fillMode);
  const platformId = useStudio((s) => s.delivery.platformId);
  const showMask = useStudio((s) => s.view.altHeld && s.tab === "detail");
  const dropRef = useShake<HTMLDivElement>(invalidPulse);

  // ------------------------------------------------------------ engine --
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let engine: GradingEngine;
    try {
      engine = new GradingEngine(canvas);
    } catch (err) {
      // WebGL2 missing / blocked / dead context: keep working on the 2D fallback.
      store.set({ engineError: err instanceof Error ? err.message : "WebGL2 unavailable", gpu: "fallback" });
      return;
    }
    setEngine(engine);
    setReady(true);
    store.set({ engineError: null, gpu: "ok" });

    let raf = 0;
    let histTimer: ReturnType<typeof setTimeout> | null = null;
    let lostTimer: ReturnType<typeof setTimeout> | null = null;
    let uploadTimer: ReturnType<typeof setTimeout> | null = null;
    let videoHandle = 0;
    let currentVideo: HTMLVideoElement | null = null;

    const computeHistogram = () => {
      histTimer = null;
      const r = engine.histogram();
      if (r) store.set({ histogram: r.hist, palette: extractPalette(r.proxy) });
    };
    const schedule = () => {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          engine.render();
          if (!histTimer) histTimer = setTimeout(computeHistogram, 110);
        });
    };
    /**
     * Explicit post-upload pass: draw now (no rAF — works in background tabs,
     * e.g. while the phone is sending over Wi-Fi), then refresh the histogram
     * and bump the epoch so preset thumbs re-render from the new texture.
     */
    const afterUpload = () => {
      engine.render();
      if (uploadTimer) clearTimeout(uploadTimer);
      uploadTimer = setTimeout(() => {
        uploadTimer = null;
        computeHistogram();
        store.set((s) => ({ renderEpoch: s.renderEpoch + 1 }));
      }, 0);
    };

    const stopVideo = () => {
      if (currentVideo) {
        const v = currentVideo as HTMLVideoElement & { cancelVideoFrameCallback?: (h: number) => void };
        if (v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(videoHandle);
        else cancelAnimationFrame(videoHandle);
        currentVideo.pause();
      }
      currentVideo = null;
      setPlaying(false);
    };

    const pumpVideo = (video: HTMLVideoElement) => {
      currentVideo = video;
      const v = video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      };
      const tick = () => {
        if (currentVideo !== video) return;
        if (video.readyState >= 2) {
          engine.setSource(video, video.videoWidth, video.videoHeight);
          schedule();
        }
        videoHandle = v.requestVideoFrameCallback ? v.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
      };
      tick();
      video.onplay = () => setPlaying(true);
      video.onpause = () => setPlaying(false);
      video.play().catch(() => setPlaying(false));
    };

    const loadSource = (s: StudioState) => {
      stopVideo();
      const it = activeItem(s);
      if (!it?.source) return;
      const ok = engine.setSource(it.source, it.width, it.height);
      if (!engine.lost) store.set({ gpu: ok ? "ok" : "fallback" });
      if (it.source instanceof HTMLVideoElement) pumpVideo(it.source);
      if (ok) afterUpload();
    };

    const applyMask = (s: StudioState) => engine.setBrushMask(brushMaskFor(s.activeId, s));
    const applyLut = (s: StudioState) => {
      engine.setLut(s.luts.find((l) => l.id === s.activeLutId)?.lut ?? null);
    };
    const applyView = (s: StudioState) =>
      engine.setView({
        split: s.view.split ?? -1,
        peek: s.view.peek,
        showMask: s.view.altHeld && s.tab === "detail",
      });

    engine.onLost = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      store.set({ gpu: "restoring" });
      // Browsers usually restore within a second. If not, remount a fresh
      // <canvas> (new context); after 3 failed attempts stay on the 2D fallback.
      lostTimer = setTimeout(() => {
        if (!engine.lost) return;
        if (remounts.current < 3) {
          remounts.current++;
          setCanvasKey((k) => k + 1);
        } else store.set({ gpu: "fallback" });
      }, 2500);
    };
    engine.onRestored = () => {
      if (lostTimer) clearTimeout(lostTimer);
      const s = store.get();
      engine.setParams(gateParams(s.params, s));
      applyMask(s);
      applyView(s);
      store.set({ gpu: "ok" });
      afterUpload();
    };

    let prev = store.get();
    engine.setParams(gateParams(prev.params, prev));
    applyMask(prev);
    applyLut(prev);
    applyView(prev);
    loadSource(prev);

    const unsub = store.subscribe(() => {
      const s = store.get();
      const p = prev;
      prev = s; // update first: handlers below may set() re-entrantly
      const a = activeItem(s);
      const b = activeItem(p);
      if (s.activeId !== p.activeId || a?.source !== b?.source) loadSource(s);
      if (s.activeId !== p.activeId || s.brushEpoch !== p.brushEpoch || s.labs !== p.labs) {
        applyMask(s);
        schedule();
      }
      if (s.params !== p.params || s.labs !== p.labs) {
        engine.setParams(gateParams(s.params, s));
        schedule();
      }
      if (s.activeLutId !== p.activeLutId || s.luts !== p.luts) {
        applyLut(s);
        schedule();
      }
      if (
        s.view.split !== p.view.split ||
        s.view.peek !== p.view.peek ||
        s.view.altHeld !== p.view.altHeld ||
        s.tab !== p.tab
      ) {
        applyView(s);
        schedule();
      }
    });

    // Coming back to the tab (e.g. after AirDrop-ing from the phone): repaint.
    const onVisible = () => {
      if (document.visibilityState === "visible") schedule();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      unsub();
      document.removeEventListener("visibilitychange", onVisible);
      stopVideo();
      cancelAnimationFrame(raf);
      if (histTimer) clearTimeout(histTimer);
      if (lostTimer) clearTimeout(lostTimer);
      if (uploadTimer) clearTimeout(uploadTimer);
      engine.dispose();
      setEngine(null);
    };
  }, [canvasKey]);

  // 2D fallback: keeps frame + histogram alive while the GPU path is down.
  useEffect(() => {
    if (gpu === "ok") return;
    const draw = () => {
      const s = store.get();
      const it = activeItem(s);
      const c = fallbackRef.current;
      if (!it?.source || !c) return;
      drawFallback(c, it.source, it.width, it.height, s.params);
      const r = histogramFrom(c, c.width, c.height);
      store.set({ histogram: r.hist, palette: extractPalette(r.proxy) });
    };
    draw();
    let prevParams = store.get().params;
    let prevId = store.get().activeId;
    const unsub = store.subscribe(() => {
      const s = store.get();
      if (s.params === prevParams && s.activeId === prevId) return;
      prevParams = s.params;
      prevId = s.activeId;
      draw();
    });
    store.set((s) => ({ renderEpoch: s.renderEpoch + 1 }));
    return () => {
      unsub();
    };
  }, [gpu, item]);

  // Contain-fit the canvas into the stage (pixel-exact, no layout shift).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry.contentRect;
      setBox({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ------------------------------------------------------ zoom & pan --
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ dist: number; zoom: number; mid: { x: number; y: number }; pan: { x: number; y: number } } | null>(null);

  const zoomAt = useCallback((nextZoom: number, clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = clientX - (r.left + r.width / 2);
    const py = clientY - (r.top + r.height / 2);
    const { zoom, panX, panY } = store.get().view;
    const z = clampZoom(nextZoom);
    const qx = (px - panX) / zoom;
    const qy = (py - panY) / zoom;
    setView({ zoom: z, panX: z === 1 ? 0 : px - qx * z, panY: z === 1 ? 0 : py - qy * z });
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!store.get().activeId) return;
      e.preventDefault();
      const { zoom } = store.get().view;
      zoomAt(zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  /** [WIP] brush: map a client point into 0..1 image coords of the active frame. */
  const brushAt = (e: { clientX: number; clientY: number }) => {
    const s = store.get();
    const it = activeItem(s);
    const c = canvasRef.current;
    if (!it || !c || s.brush.mode === "off" || !labEnabled(s, "skinBrush")) return false;
    const r = c.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (x < 0 || y < 0 || x > 1 || y > 1) return true;
    // Map through the straighten rotation so strokes land on the right source pixels.
    const [sx, sy] = getEngine()?.viewToSource(x, y) ?? [x, y];
    paintDab(it.id, it.width, it.height, sx, sy, s.brush.size, s.brush.mode);
    store.set((st) => ({ brushEpoch: st.brushEpoch + 1 }));
    return true;
  };
  const painting = useRef(false);

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-no-pan]")) return;
    if (brushAt(e)) {
      painting.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    const pts = [...pointers.current.values()];
    const { zoom, panX, panY } = store.get().view;
    if (pts.length === 2) {
      gesture.current = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        zoom,
        mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
        pan: { x: panX, y: panY },
      };
    } else {
      gesture.current = { dist: 0, zoom, mid: { x: e.clientX, y: e.clientY }, pan: { x: panX, y: panY } };
    }
  };
  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (brushMode !== "off") setCursor({ x: e.clientX, y: e.clientY });
    if (painting.current) {
      brushAt(e);
      return;
    }
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    const g = gesture.current;
    if (pts.length >= 2 && g.dist > 0) {
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const z = clampZoom(g.zoom * (dist / g.dist));
      setView({ zoom: z, panX: g.pan.x + (mid.x - g.mid.x), panY: g.pan.y + (mid.y - g.mid.y) });
    } else if (pts.length === 1 && store.get().view.zoom > 1.001) {
      setView({ panX: g.pan.x + (e.clientX - g.mid.x), panY: g.pan.y + (e.clientY - g.mid.y) });
    }
  };
  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (painting.current) {
      painting.current = false;
      return;
    }
    pointers.current.delete(e.pointerId);
    const remaining = [...pointers.current.values()];
    const { zoom, panX, panY } = store.get().view;
    gesture.current = remaining.length
      ? { dist: 0, zoom, mid: remaining[0], pan: { x: panX, y: panY } }
      : null;
  };
  const toggleFit = (e: React.MouseEvent) => {
    const { zoom } = store.get().view;
    if (zoom > 1.01) setView({ zoom: 1, panX: 0, panY: 0 });
    else zoomAt(2, e.clientX, e.clientY);
  };

  // ------------------------------------------------------- split view --
  const dragSplit = (e: RPointerEvent<HTMLDivElement>) => {
    const frame = canvasRef.current?.getBoundingClientRect();
    if (!frame) return;
    const move = (ev: PointerEvent) => {
      setView({ split: Math.min(0.98, Math.max(0.02, (ev.clientX - frame.left) / frame.width)) });
    };
    move(e.nativeEvent);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const video = isVideoEl(item?.source) ? item.source : null;
  const platform = platformById(platformId);
  const guideAspect = platform.frame ? platform.frame.w / platform.frame.h : null;
  const imgAspect = item ? item.width / Math.max(1, item.height) : 1;
  const pad = box.w < 640 ? 12 : 32;
  const availW = Math.max(1, box.w - pad * 2);
  const availH = Math.max(1, box.h - pad * 2);
  const fit =
    availW / availH > imgAspect
      ? { w: Math.round(availH * imgAspect), h: Math.round(availH) }
      : { w: Math.round(availW), h: Math.round(availW / imgAspect) };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* ── Toolbar ─────────────────────────────────────────────── */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-hairline px-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={view.split !== null ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Toggle split before/after"
              aria-pressed={view.split !== null}
              onClick={() => setView({ split: view.split === null ? 0.5 : null })}
            >
              <IconSwap state={view.split !== null}>{view.split !== null ? <Columns2 /> : <Square />}</IconSwap>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Split before / after · hold <kbd className="font-mono">\</kbd> to peek</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={view.grid ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Toggle rule-of-thirds grid"
              aria-pressed={view.grid}
              onClick={() => setView({ grid: !view.grid })}
            >
              <Grid3x3 />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Rule of thirds</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={view.safeZone ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Toggle crop and safe-zone guide"
              aria-pressed={view.safeZone}
              onClick={() => setView({ safeZone: !view.safeZone })}
            >
              <ScanLine />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{platform.label} crop &amp; safe-zone guide</TooltipContent>
        </Tooltip>
        <span className="mx-0.5 h-4 w-px bg-hairline" />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={mockupMode !== "off" ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Toggle Instagram feed / story mockup"
              aria-pressed={mockupMode !== "off"}
              disabled={!item || item.kind !== "image"}
              onClick={() => store.set((s) => ({ mockup: { ...s.mockup, mode: s.mockup.mode === "off" ? "feed" : "off" } }))}
            >
              <Smartphone />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Feed &amp; Story mockup — dark #000 / light #FFF</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Seamless carousel splitter"
              disabled={!item || item.kind !== "image"}
              onClick={() => store.set({ carouselOpen: true })}
            >
              <GalleryHorizontalEnd />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Seamless Carousel — split into 4:5 slides</TooltipContent>
        </Tooltip>
        {video && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={playing ? "Pause video" : "Play video"}
            onClick={() => (video.paused ? video.play() : video.pause())}
          >
            <IconSwap state={playing}>{playing ? <Pause /> : <Play />}</IconSwap>
          </Button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <AnimatePresence>
            {(view.peek || showMask) && (
              <motion.span
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={SPRING}
                className="rounded-full border border-accent-gold/40 bg-accent-gold/10 px-2 py-0.5 font-mono text-[10px] tracking-wider text-accent-gold"
              >
                {view.peek ? "ORIGINAL" : "EDGE MASK"}
              </motion.span>
            )}
          </AnimatePresence>
          {item && (
            <span className="hidden font-mono text-[10px] text-muted-foreground tabular-nums md:inline">
              {item.width}×{item.height}
            </span>
          )}
          <button
            type="button"
            onClick={() => setView({ zoom: 1, panX: 0, panY: 0 })}
            className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Fit to screen"
          >
            <Maximize className="size-3.5" />
            <NumberPop value={view.zoom * 100} format={(v) => `${v.toFixed(0)}%`} pop={false} />
          </button>
        </div>
      </div>

      {/* ── Stage ───────────────────────────────────────────────── */}
      <div
        ref={containerRef}
        className={cn(
          "kroma-canvas-bg relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden select-none",
          brushMode !== "off" ? "cursor-none" : view.zoom > 1.001 && "cursor-grab active:cursor-grabbing",
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setCursor(null)}
        onDoubleClick={brushMode !== "off" ? undefined : toggleFit}
      >
        <div
          className={cn("absolute inset-0 flex items-center justify-center", !item && "invisible")}
          style={{
            transform: `translate3d(${view.panX}px, ${view.panY}px, 0) scale(${view.zoom})`,
            transformOrigin: "center center",
          }}
        >
          <div className="relative shrink-0" style={{ width: fit.w, height: fit.h }}>
            <canvas
              key={canvasKey}
              ref={canvasRef}
              className={cn("block size-full shadow-[0_30px_80px_-30px_rgba(0,0,0,0.6)]", gpu !== "ok" && "invisible")}
              style={{ imageRendering: view.zoom > 2.5 ? "pixelated" : "auto" }}
              aria-label="Graded preview"
            />
            {gpu !== "ok" && (
              <>
                <canvas
                  ref={fallbackRef}
                  className="absolute inset-0 block size-full"
                  style={{ imageRendering: view.zoom > 2.5 ? "pixelated" : "auto" }}
                  aria-label="Graded preview (2D fallback)"
                />
                <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[9px] tracking-widest text-amber-300">
                  {gpu === "restoring" ? "GPU RESET · RESTORING…" : "2D FALLBACK · APPROX. GRADE"}
                </span>
              </>
            )}
            {/* rule of thirds */}
            {view.grid && (
              <div aria-label={view.gridMode === "golden" ? "Golden ratio grid" : "Rule of thirds grid"} className="pointer-events-none absolute inset-0">
                {(view.gridMode === "golden" ? [0.382, 0.618] : [1 / 3, 2 / 3]).map((f) => (
                  <div
                    key={`v${f}`}
                    className={cn("absolute inset-y-0 w-px mix-blend-difference", view.gridMode === "golden" ? "bg-amber-200/60" : "bg-white/40")}
                    style={{ left: `${f * 100}%` }}
                  />
                ))}
                {(view.gridMode === "golden" ? [0.382, 0.618] : [1 / 3, 2 / 3]).map((f) => (
                  <div
                    key={`h${f}`}
                    className={cn("absolute inset-x-0 h-px mix-blend-difference", view.gridMode === "golden" ? "bg-amber-200/60" : "bg-white/40")}
                    style={{ top: `${f * 100}%` }}
                  />
                ))}
                {view.gridMode === "golden" && (
                  <span className="absolute right-1 bottom-1 font-mono text-[8px] tracking-widest text-amber-100/80 mix-blend-difference">φ 1.618</span>
                )}
              </div>
            )}
            {/* platform crop + safe-zone guide */}
            {view.safeZone && guideAspect && (
              <CropGuide imgAspect={imgAspect} frameAspect={guideAspect} zone={platform.safeZone} />
            )}
            {/* split handle */}
            {view.split !== null && (
              <div
                data-no-pan
                className="absolute inset-y-0 z-10 w-8 -translate-x-1/2 cursor-ew-resize touch-none"
                style={{ left: `${view.split * 100}%` }}
                onPointerDown={dragSplit}
                role="slider"
                aria-label="Before / after divider"
                aria-valuenow={Math.round(view.split * 100)}
                aria-valuemin={0}
                aria-valuemax={100}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft") setView({ split: Math.max(0.02, (view.split ?? 0.5) - 0.02) });
                  if (e.key === "ArrowRight") setView({ split: Math.min(0.98, (view.split ?? 0.5) + 0.02) });
                }}
              >
                <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/85 shadow-[0_0_0_1px_rgba(0,0,0,0.25)]" />
                <div className="absolute top-1/2 left-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/70 bg-black/50 text-white backdrop-blur">
                  <Columns2 className="size-3.5" />
                </div>
                <span className="absolute top-2 right-5 rounded bg-black/55 px-1.5 py-0.5 font-mono text-[9px] tracking-widest text-white/85">BEFORE</span>
                <span className="absolute top-2 left-5 rounded bg-black/55 px-1.5 py-0.5 font-mono text-[9px] tracking-widest text-white/85">AFTER</span>
              </div>
            )}
          </div>
        </div>

        {/* [WIP] brush cursor */}
        {brushMode !== "off" && cursor && item && (
          <div
            aria-hidden
            className={cn(
              "pointer-events-none fixed z-30 -translate-x-1/2 -translate-y-1/2 rounded-full border",
              brushMode === "heal" ? "border-emerald-300" : brushMode === "erase" ? "border-white/70 border-dashed" : "border-rose-300",
            )}
            style={{
              left: cursor.x,
              top: cursor.y,
              width: brushSize * 2 * Math.max(fit.w, fit.h) * view.zoom,
              height: brushSize * 2 * Math.max(fit.w, fit.h) * view.zoom,
              boxShadow: "0 0 0 1px rgba(0,0,0,0.5)",
            }}
          />
        )}

        {/* Empty / loading states */}
        {!item && (
          <div className="absolute inset-0 grid place-items-center p-6">
            {anyDecoding ? (
              <div className="flex w-full max-w-md flex-col items-center gap-3">
                <Skeleton className="kroma-skeleton aspect-[3/2] w-full rounded-lg" />
                <span className="font-mono text-[11px] tracking-wider text-muted-foreground">DECODING · HEIC / PRORAW / VIDEO</span>
              </div>
            ) : engineError ? (
              <div className="max-w-sm rounded-xl border border-destructive/40 bg-panel p-6 text-center text-sm">
                <p className="font-medium">GPU pipeline unavailable — 2D fallback active</p>
                <p className="mt-1 text-muted-foreground">{engineError}. Frames still preview with an approximate grade; full grading &amp; export need WebGL2 (Chrome, Edge, Firefox, Safari 15+).</p>
              </div>
            ) : (
              <div
                ref={dropRef}
                className="flex w-full max-w-lg flex-col items-center gap-5 rounded-2xl border border-dashed border-border bg-panel/60 px-6 py-10 text-center backdrop-blur-sm sm:px-10 sm:py-14"
              >
                <div className="grid size-12 place-items-center rounded-xl border border-border bg-background">
                  <Film className="size-5 text-accent-gold" />
                </div>
                <div className="flex flex-col gap-1.5">
                  <h2 className="text-lg font-semibold tracking-tight">Drop your frames into the darkroom</h2>
                  <p className="text-[13px] leading-relaxed text-muted-foreground">
                    JPEG · PNG · HEIC · iPhone ProRAW (DNG) · MP4 / MOV · <span className="font-mono">.cube</span> LUTs.
                    <br />
                    Everything is decoded, graded and encoded on this device.
                  </p>
                </div>
                <Button onClick={() => fileInput.current?.click()} disabled={!ready}>
                  <Upload data-icon="inline-start" />
                  Browse files
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Gooey quick tools */}
        {item && (
          <div data-no-pan className="absolute right-4 bottom-4 z-20">
            <GooeyFab
              actions={[
                { id: "lut", label: "Add .cube LUT", icon: <Film className="size-4" />, onSelect: () => lutInput.current?.click() },
                {
                  id: "frame",
                  label: fillMode === "matte" ? "Frame border: on" : "Frame border",
                  icon: <Frame className="size-4" />,
                  active: fillMode === "matte",
                  onSelect: () =>
                    store.set((s) => ({
                      delivery: { ...s.delivery, fillMode: s.delivery.fillMode === "matte" ? "ambient" : "matte" },
                    })),
                },
                {
                  id: "safe",
                  label: "Safe-zone grid",
                  icon: <ScanLine className="size-4" />,
                  active: view.safeZone,
                  onSelect: () => setView({ safeZone: !store.get().view.safeZone }),
                },
              ]}
            />
          </div>
        )}
      </div>

      {/* Feed / Story frame simulator (sits over the stage, under the toolbar) */}
      <SocialMockup />

      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        accept="image/*,video/*,.heic,.heif,.dng,.cube,.json"
        onChange={(e) => {
          if (e.target.files) importFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={lutInput}
        type="file"
        hidden
        accept=".cube"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) loadLutFile(f);
          e.target.value = "";
        }}
      />
    </div>
  );
}

/** Darkens what a crop would discard and draws Instagram UI safe zones inside the kept frame. */
function CropGuide({
  imgAspect,
  frameAspect,
  zone,
}: {
  imgAspect: number;
  frameAspect: number;
  zone: "story" | "reels" | "tiktok" | null;
}) {
  let w = 1;
  let h = 1;
  if (imgAspect > frameAspect) w = frameAspect / imgAspect;
  else h = imgAspect / frameAspect;
  const left = (1 - w) / 2;
  const top = (1 - h) / 2;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div
        className="absolute border border-accent-gold/80"
        style={{
          left: `${left * 100}%`,
          top: `${top * 100}%`,
          width: `${w * 100}%`,
          height: `${h * 100}%`,
          boxShadow: "0 0 0 9999px rgba(0,0,0,0.45)",
        }}
      >
        {zone === "tiktok" && <TikTokSafeZone />}
        {zone && zone !== "tiktok" && (
          <>
            <div className="absolute inset-x-0 top-0 bg-[repeating-linear-gradient(135deg,rgba(245,158,11,0.18)_0_6px,transparent_6px_12px)]" style={{ height: "13%" }} />
            <div
              className="absolute inset-x-0 bottom-0 bg-[repeating-linear-gradient(135deg,rgba(245,158,11,0.18)_0_6px,transparent_6px_12px)]"
              style={{ height: zone === "reels" ? "26%" : "18%" }}
            />
            {zone === "reels" && (
              <div className="absolute top-[40%] right-0 bottom-[26%] w-[14%] bg-[repeating-linear-gradient(135deg,rgba(245,158,11,0.18)_0_6px,transparent_6px_12px)]" />
            )}
          </>
        )}
        <span className="absolute -top-5 left-0 font-mono text-[9px] tracking-widest text-accent-gold">CROP · SAFE ZONE</span>
      </div>
    </div>
  );
}

/**
 * TikTok UI safe zone on a 1080×1920 frame (commonly-cited creator margins):
 * top 108 px, bottom 320 px (caption + music), left 60 px, right 120 px, and the
 * like/comment/share rail (≈180 px) from y≈840. Percentages keep it resolution-free.
 */
function TikTokSafeZone() {
  const hatch = "bg-[repeating-linear-gradient(135deg,rgba(34,211,238,0.2)_0_6px,transparent_6px_12px)]";
  return (
    <div aria-label="TikTok safe zone" className="absolute inset-0">
      <div className={cn("absolute inset-x-0 top-0", hatch)} style={{ height: `${(108 / 1920) * 100}%` }} />
      <div className={cn("absolute inset-x-0 bottom-0", hatch)} style={{ height: `${(320 / 1920) * 100}%` }} />
      <div className={cn("absolute top-0 bottom-0 left-0", hatch)} style={{ width: `${(60 / 1080) * 100}%` }} />
      <div className={cn("absolute top-0 right-0 bottom-0", hatch)} style={{ width: `${(120 / 1080) * 100}%` }} />
      <div
        className={cn("absolute right-0", hatch)}
        style={{ top: `${(840 / 1920) * 100}%`, bottom: `${(320 / 1920) * 100}%`, width: `${(180 / 1080) * 100}%` }}
      />
      <div
        className="absolute border border-dashed border-cyan-300/70"
        style={{
          left: `${(60 / 1080) * 100}%`,
          right: `${(120 / 1080) * 100}%`,
          top: `${(108 / 1920) * 100}%`,
          bottom: `${(320 / 1920) * 100}%`,
        }}
      >
        <span className="absolute bottom-1 left-1 font-mono text-[8px] tracking-widest text-cyan-200/90">TIKTOK SAFE</span>
      </div>
    </div>
  );
}

export { getEngine };
