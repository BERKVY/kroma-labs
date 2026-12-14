"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Bookmark, Heart, Loader2, MessageCircle, MoreHorizontal, Send, X } from "lucide-react";
import { composeForPlatform, exifStamp, type Resizer } from "@/engine/canvasFill";
import { resolvePlatform } from "@/engine/smartCompressor";
import { cn } from "@/lib/utils";
import { activeItem, getEngine, store, useStudio, type MockupMode } from "./store";
import { SPRING } from "./motion/spring";

/** Fast canvas resampler — the mockup is a preview; exports still use Lanczos3. */
const fastResize: Resizer = async (img, w, h) => {
  const src = document.createElement("canvas");
  src.width = img.width;
  src.height = img.height;
  src.getContext("2d")!.putImageData(img, 0, 0);
  const dst = document.createElement("canvas");
  dst.width = w;
  dst.height = h;
  const ctx = dst.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, w, h);
  return { image: ctx.getImageData(0, 0, w, h), method: "canvas" };
};

function useComposite(mode: MockupMode) {
  const item = useStudio(activeItem);
  const params = useStudio((s) => s.params);
  const fill = useStudio((s) => s.delivery.fillMode);
  const tone = useStudio((s) => s.delivery.matteTone);
  const stampOn = useStudio((s) => s.delivery.stamp);
  const [url, setUrl] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (mode === "off" || !item?.source) return;
    const my = ++seq.current;
    const t = setTimeout(async () => {
      const engine = getEngine();
      if (!engine || item.kind !== "image") return;
      const s = Math.min(1, 1440 / Math.max(item.width, item.height));
      const graded = engine.renderToImageData(Math.round(item.width * s), Math.round(item.height * s), { params });
      engine.render();
      const p = resolvePlatform(mode === "feed" ? "ig-portrait" : "ig-story", true);
      const comp = await composeForPlatform(
        graded,
        p,
        { mode: fill, matteTone: tone, stamp: stampOn ? exifStamp(item.telemetry) : undefined, palette: store.get().palette },
        fastResize,
      );
      if (my !== seq.current) return;
      const c = document.createElement("canvas");
      c.width = comp.image.width;
      c.height = comp.image.height;
      c.getContext("2d")!.putImageData(comp.image, 0, 0);
      setUrl(c.toDataURL("image/jpeg", 0.88));
    }, 260);
    return () => clearTimeout(t);
  }, [mode, item, params, fill, tone, stampOn]);

  return item?.kind === "image" ? url : null;
}

/**
 * Feed / Story frame simulator over the canvas: shows the graded, composed
 * delivery against pure #000 (dark mode) and #FFF (light mode) app chrome so
 * harsh edges, matte borders and vignettes can be judged before posting.
 */
export function SocialMockup() {
  const mockup = useStudio((s) => s.mockup);
  const url = useComposite(mockup.mode);
  const set = (patch: Partial<typeof mockup>) => store.set((s) => ({ mockup: { ...s.mockup, ...patch } }));

  return (
    <AnimatePresence>
      {mockup.mode !== "off" && (
        <motion.div
          data-no-pan
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="absolute inset-x-0 top-10 bottom-0 z-30 flex flex-col bg-background/95 backdrop-blur-sm"
        >
          <div className="flex items-center gap-2 border-b border-hairline px-3 py-2">
            <Seg value={mockup.mode} options={[["feed", "Feed 4:5"], ["story", "Story 9:16"]]} onChange={(v) => set({ mode: v as MockupMode })} />
            <Seg value={mockup.bg} options={[["dark", "Dark #000"], ["light", "Light #FFF"]]} onChange={(v) => set({ bg: v as "dark" | "light" })} />
            <span className="ml-auto hidden font-mono text-[10px] tracking-wider text-muted-foreground md:block">LIVE · UPDATES AS YOU GRADE</span>
            <button type="button" aria-label="Close mockup" onClick={() => set({ mode: "off" })} className="grid size-7 place-items-center rounded-md hover:bg-muted">
              <X className="size-4" />
            </button>
          </div>
          <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-4">
            {!url ? (
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            ) : mockup.mode === "feed" ? (
              <FeedPhone url={url} dark={mockup.bg === "dark"} />
            ) : (
              <StoryPhone url={url} dark={mockup.bg === "dark"} />
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Seg({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <div className="relative flex rounded-lg border border-border p-0.5">
      {options.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)} className={cn("relative z-10 rounded-md px-2.5 py-1 text-[11px] font-medium", value === v ? "text-background" : "text-muted-foreground")}>
          {value === v && <motion.span layoutId={`seg-${options[0][0]}`} transition={SPRING} className="absolute inset-0 -z-10 rounded-md bg-foreground" />}
          {l}
        </button>
      ))}
    </div>
  );
}

function Shell({ dark, children, story }: { dark: boolean; children: React.ReactNode; story?: boolean }) {
  return (
    <motion.div
      layout
      transition={SPRING}
      className={cn(
        "relative flex w-[300px] flex-col overflow-hidden rounded-[34px] border-[7px] shadow-2xl",
        dark ? "border-zinc-800 bg-black text-white" : "border-zinc-300 bg-white text-black",
        story && "aspect-[9/19.5]",
      )}
    >
      <div className="flex h-7 shrink-0 items-center justify-between px-6 pt-1 text-[11px] font-semibold">
        <span>9:41</span>
        <span className="h-4 w-20 rounded-full bg-black" />
        <span>●●●</span>
      </div>
      {children}
    </motion.div>
  );
}

function FeedPhone({ url, dark }: { url: string; dark: boolean }) {
  const muted = dark ? "text-white/60" : "text-black/55";
  return (
    <Shell dark={dark}>
      <div className="flex h-10 items-center px-3 text-[15px] font-semibold tracking-tight">Home</div>
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="size-7 rounded-full bg-gradient-to-tr from-amber-400 via-rose-500 to-fuchsia-600 p-[2px]">
          <span className={cn("block size-full rounded-full", dark ? "bg-zinc-700" : "bg-zinc-300")} />
        </span>
        <span className="text-[12px] font-semibold">your.studio</span>
        <MoreHorizontal className="ml-auto size-4" />
      </div>
      <img src={url} alt="Feed preview" className="block aspect-[4/5] w-full object-cover" draggable={false} />
      <div className="flex items-center gap-3.5 px-3 pt-2.5">
        <Heart className="size-5" />
        <MessageCircle className="size-5" />
        <Send className="size-5" />
        <Bookmark className="ml-auto size-5" />
      </div>
      <div className="px-3 pt-1.5 pb-4 text-[11.5px] leading-snug">
        <p className="font-semibold">1,284 likes</p>
        <p>
          <span className="font-semibold">your.studio</span> Graded in KROMA // LABS
        </p>
        <p className={cn("pt-1 text-[10px]", muted)}>2 hours ago</p>
      </div>
    </Shell>
  );
}

function StoryPhone({ url, dark }: { url: string; dark: boolean }) {
  return (
    <Shell dark={dark} story>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-b-[26px] bg-black">
        <img src={url} alt="Story preview" className="absolute inset-0 size-full object-cover" draggable={false} />
        <div className="absolute inset-x-2 top-2 flex gap-1">
          <span className="h-[2px] flex-1 rounded-full bg-white" />
          <span className="h-[2px] flex-1 rounded-full bg-white/40" />
        </div>
        <div className="absolute inset-x-3 top-5 flex items-center gap-2 text-white">
          <span className={cn("size-6 rounded-full", "bg-zinc-500")} />
          <span className="text-[11px] font-semibold drop-shadow">your.studio</span>
          <span className="text-[10px] text-white/70 drop-shadow">2h</span>
          <X className="ml-auto size-4 drop-shadow" />
        </div>
        <div className="absolute inset-x-3 bottom-3 flex items-center gap-2 text-white">
          <span className="flex h-8 flex-1 items-center rounded-full border border-white/70 px-3 text-[10.5px] text-white/90">Send message</span>
          <Heart className="size-5 drop-shadow" />
          <Send className="size-5 drop-shadow" />
        </div>
      </div>
      <div className="h-5 shrink-0" />
    </Shell>
  );
}
