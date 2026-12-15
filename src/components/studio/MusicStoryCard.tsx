"use client";

/** Photo → 1080×1920 60 fps MP4, for stories that will carry music. */
import { Clapperboard, Music2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { exportStoryVideo } from "./actions";
import { store, useStudio } from "./store";

export function MusicStoryCard() {
  const motion = useStudio((s) => s.delivery.storyMotion);
  const working = useStudio((s) => s.job.status === "working");

  return (
    <section aria-label="Music story" className="flex flex-col gap-2.5 rounded-xl border border-border bg-background/40 p-3">
      <span className="flex items-center gap-1.5 font-mono text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
        <Music2 className="size-3.5 text-accent-gold" />
        Music story
      </span>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Add music to a photo story and Instagram turns it into its own low-bitrate video. A real 1080×1920 60 fps MP4 takes the video path instead.
      </p>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground">Motion</span>
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={String(motion)}
          onValueChange={(v) => v && store.set((s) => ({ delivery: { ...s.delivery, storyMotion: v === "3" ? 3 : 0 } }))}
          aria-label="Story motion"
        >
          <ToggleGroupItem value="0" className="h-7 px-2.5 text-[11px]">Static 0%</ToggleGroupItem>
          <ToggleGroupItem value="3" className="h-7 px-2.5 text-[11px]">Gentle zoom 3%</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <Button variant="outline" className="h-auto min-h-9 py-2 text-[12px] whitespace-normal" disabled={working} onClick={() => exportStoryVideo()}>
        <Clapperboard data-icon="inline-start" />
        Export as Story Video (For Music Stories)
      </Button>
    </section>
  );
}
