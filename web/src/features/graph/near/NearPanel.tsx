import { useMemo } from "react";
import { cn } from "@/lib/utils";
import type { GNode } from "../types";
import { bestSim, countAbove, percent, type NearFile, type NearScene } from "./model";
import { nearActive, useNear } from "./store";

interface Props {
  home: NearFile;
  /** what is drawn now (null: no neighbour page on the graph) */
  scene: NearScene | null;
  /** this knowledge base's pages, by node id */
  byId: ReadonlyMap<string, GNode>;
  /** the link to a page of another knowledge base */
  pageHref: (slug: string, kb: string) => string;
  /** a neighbour file is still on its way */
  loading?: boolean;
  className?: string;
}

/**
 * The neighbour knowledge bases control: folded it is one small button; unfolded it lists a page's closest pages
 * elsewhere (from the node menu), switches the global view on and sets how close a page must be to be drawn.
 */
export function NearPanel({ home, scene, byId, pageHref, loading, className }: Props) {
  const s = useNear();
  const on = nearActive(s);
  const floor = Math.ceil(home.floor * 100);
  const top = Math.max(floor + 1, Math.floor(bestSim(home) * 100));
  const would = useMemo(() => countAbove(home, s.threshold), [home, s.threshold]);
  const listed = s.listFor ? byId.get(s.listFor) : undefined;
  const hits = listed ? (home.pages[listed.slug ?? listed.id] ?? []) : [];
  const drawn = scene?.foreign.size ?? 0;

  if (!s.panel)
    return (
      <button
        type="button"
        data-testid="near-toggle"
        className={cn("pointer-events-auto rounded-full border bg-card px-3 py-1 text-xs shadow-[var(--shadow)] hover:bg-accent", className)}
        title="Pages of other knowledge bases that are close in meaning to pages of this one"
        onClick={() => s.setPanel(true)}
      >
        Neighbour KBs{on ? ` · ${drawn}` : ""}
      </button>
    );

  return (
    <section
      data-testid="near-panel"
      data-near-panel
      aria-label="Neighbour knowledge bases"
      className={cn("pointer-events-auto flex max-h-[min(34rem,calc(100%-16rem))] w-80 max-w-[calc(100%-1.5rem)] flex-col gap-3 overflow-y-auto rounded-lg border bg-card p-3 text-sm shadow-[var(--shadow)]", className)}
    >
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-medium">Neighbour knowledge bases</h2>
        <button type="button" className="rounded px-1.5 text-muted-foreground hover:bg-accent" aria-label="Fold the neighbour panel" onClick={() => s.setPanel(false)}>
          ×
        </button>
      </header>

      {listed && (
        <div className="flex flex-col gap-1" data-testid="near-list">
          <p className="text-xs text-muted-foreground">
            Closest to <b className="text-foreground">{listed.title || listed.id}</b> in other knowledge bases
          </p>
          {hits.length === 0 && <p className="text-xs">No page elsewhere is close to this one.</p>}
          {/* its own scroll, so the button under it and the controls below stay in view */}
          <ul className="flex max-h-56 flex-col overflow-y-auto">
            {hits.map((h) => (
              <li key={`${h.kb}:${h.slug}`}>
                <a className="flex items-baseline gap-2 rounded px-1.5 py-1 hover:bg-accent" href={pageHref(h.slug, h.kb)} title={`Open in ${home.kbs[h.kb]?.name ?? h.kb}`}>
                  <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{percent(h.sim)}</span>
                  <span className="min-w-0">
                    <span className="block truncate">{h.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{home.kbs[h.kb]?.name ?? h.kb}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {hits.length > 0 && (
            <button type="button" className="self-start rounded border px-2 py-1 text-xs hover:bg-accent" onClick={() => s.show(listed.id)}>
              Show on the graph
            </button>
          )}
        </div>
      )}

      <label className="flex cursor-pointer items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={s.global} onChange={(e) => s.setGlobal(e.target.checked)} data-testid="near-global" />
        <span>
          Show every close page
          <span className="block text-xs text-muted-foreground">All pages of other knowledge bases that are close to any page here.</span>
        </span>
      </label>

      <label className="flex flex-col gap-1">
        <span className="flex items-baseline justify-between">
          <span>
            At least <b className="tabular-nums">{percent(s.threshold)}</b> similar
          </span>
          <span className="text-xs text-muted-foreground" data-testid="near-count">
            {would} page{would === 1 ? "" : "s"}
          </span>
        </span>
        <input
          type="range"
          min={floor}
          max={top}
          step={1}
          value={Math.round(Math.min(Math.max(s.threshold * 100, floor), top))}
          onChange={(e) => s.setThreshold(Number(e.target.value) / 100)}
          aria-label="Lowest similarity drawn"
        />
        <span className="text-xs text-muted-foreground">The closest pair here is {percent(bestSim(home))} similar.</span>
      </label>

      {on && (
        <div className="flex flex-col gap-1" data-testid="near-kbs">
          <p className="text-xs text-muted-foreground">
            {drawn} page{drawn === 1 ? "" : "s"} of {scene?.kbs.length ?? 0} knowledge base{scene?.kbs.length === 1 ? "" : "s"} on the graph{loading ? " (loading more)" : ""}
          </p>
          <ul className="flex flex-col text-xs">
            {(scene?.kbs ?? []).map((k) => (
              <li key={k.id} className="flex justify-between gap-2 px-1.5 py-0.5">
                <span className="min-w-0 truncate">
                  {k.name}
                  {k.owner && <span className="text-muted-foreground"> · {k.owner}</span>}
                </span>
                <span className="tabular-nums text-muted-foreground">{k.count}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Double-click a neighbour page to bring its own neighbours; double-click it again to read it.</p>
          <button type="button" className="self-start rounded border px-2 py-1 text-xs hover:bg-accent" onClick={() => s.clear()}>
            Clear neighbours
          </button>
        </div>
      )}
    </section>
  );
}
