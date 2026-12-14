"use client";

import { Fragment, useMemo } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { store, useStudio } from "./store";

export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0";

interface Release {
  version: string;
  date?: string;
  groups: { title: string; items: { text: string; depth: number }[] }[];
}

/** Tiny Keep-a-Changelog parser: ## [x.y.z] - date / ### Group / - bullet. */
function parse(md: string): Release[] {
  const out: Release[] = [];
  let rel: Release | null = null;
  let group: Release["groups"][number] | null = null;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const h2 = /^##\s+\[([^\]]+)\](?:\s*-\s*(.+))?/.exec(line);
    if (h2) {
      rel = { version: h2[1], date: h2[2]?.trim(), groups: [] };
      group = null;
      out.push(rel);
      continue;
    }
    const h3 = /^###\s+(.+)/.exec(line);
    if (h3 && rel) {
      group = { title: h3[1].trim(), items: [] };
      rel.groups.push(group);
      continue;
    }
    const li = /^(\s*)[-*]\s+(.+)/.exec(line);
    if (li && group) group.items.push({ text: li[2], depth: Math.min(2, Math.floor(li[1].length / 2)) });
    else if (group && line.trim() && group.items.length && /^\s{2,}/.test(raw)) group.items[group.items.length - 1].text += ` ${line.trim()}`;
  }
  return out.filter((r) => r.groups.some((g) => g.items.length));
}

/** Inline `code`, **bold** (may contain code) and *italic* — content is our own CHANGELOG.md. */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*.+?\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") && p.length > 4 ? (
          <strong key={i} className="font-semibold text-foreground">
            <Inline text={p.slice(2, -2)} />
          </strong>
        ) : p.startsWith("`") && p.endsWith("`") && p.length > 2 ? (
          <code key={i} className="rounded bg-muted px-1 py-px font-mono text-[11px]">
            {p.slice(1, -1)}
          </code>
        ) : p.startsWith("*") && p.endsWith("*") && p.length > 2 ? (
          <em key={i} className="text-muted-foreground/80">
            {p.slice(1, -1)}
          </em>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

const TONE: Record<string, string> = {
  Added: "text-emerald-500 border-emerald-500/30",
  Fixed: "text-sky-500 border-sky-500/30",
  Changed: "text-accent-gold border-accent-gold/40",
  Security: "text-red-500 border-red-500/30",
};

export function ChangelogModal({ markdown }: { markdown: string }) {
  const open = useStudio((s) => s.changelogOpen);
  const releases = useMemo(() => parse(markdown), [markdown]);

  return (
    <Dialog open={open} onOpenChange={(o) => store.set({ changelogOpen: o })}>
      <DialogContent className="flex max-h-[86dvh] flex-col gap-0 p-0 sm:max-w-xl">
        <DialogHeader className="border-b border-hairline px-6 pt-6 pb-4">
          <DialogTitle className="flex items-center gap-2">
            What&apos;s new
            <span className="rounded-full border border-accent-gold/40 px-2 py-0.5 font-mono text-[10px] tracking-widest text-accent-gold tabular-nums">
              v{APP_VERSION}
            </span>
          </DialogTitle>
          <DialogDescription>Every release of KROMA // LABS, newest first.</DialogDescription>
        </DialogHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-7 px-6 py-5">
            {releases.map((r) => (
              <section key={r.version} className="flex flex-col gap-3">
                <div className="flex items-baseline gap-2">
                  <h3 className="font-mono text-sm font-semibold tabular-nums">v{r.version}</h3>
                  {r.date && <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{r.date}</span>}
                  {r.version === APP_VERSION && (
                    <span className="rounded-full bg-accent-gold px-1.5 py-px font-mono text-[9px] font-semibold tracking-widest text-accent-gold-foreground">
                      CURRENT
                    </span>
                  )}
                </div>
                {r.groups
                  .filter((g) => g.items.length)
                  .map((g) => (
                    <div key={g.title} className="flex flex-col gap-1.5">
                      <span
                        className={`w-fit rounded border px-1.5 py-px font-mono text-[9px] tracking-[0.14em] uppercase ${TONE[g.title] ?? "border-border text-muted-foreground"}`}
                      >
                        {g.title}
                      </span>
                      <ul className="flex flex-col gap-1.5 pl-1">
                        {g.items.map((it, i) => (
                          <li
                            key={i}
                            className="flex gap-2 text-[13px] leading-snug text-muted-foreground"
                            style={{ paddingLeft: it.depth * 16 }}
                          >
                            <span
                              className={
                                it.depth
                                  ? "mt-[7px] size-1 shrink-0 rounded-full border border-foreground/40"
                                  : "mt-[7px] size-1 shrink-0 rounded-full bg-foreground/30"
                              }
                            />
                            <span>
                              <Inline text={it.text} />
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </section>
            ))}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
