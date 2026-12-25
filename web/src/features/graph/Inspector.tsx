import { Lock, LockOpen, Shield, Star, X } from "lucide-react";
import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { sourcesOf, type NeighborMap } from "./graphData";
import { LAYER_LABEL } from "./legendModel";
import { NodeSwatch } from "./encoding/NodeMarkSvg";
import type { ColorBy } from "./style";
import { bookOf, degreeOf, partOf, type GNode } from "./types";
import { useToolHost } from "./hostContext";
import { relationGroups } from "./relationGroups";
import type { Layer } from "@/api/model";
import { useFlag } from "@/flags/useFlag";
import type { GRelation } from "./types";
import { swatchColor } from "./nodeColor";
import { useFavorites } from "./favorites/store";
import { NEXT_LEVEL, useProtect } from "./protect/store";
import { LINE_COPY } from "./shell/copy";
import { useCapabilities } from "./shell/capabilities";

const NB_MAX = 40;
export const obsidianUri = (path: string) => `obsidian://open?file=${encodeURIComponent(path)}`;

interface Props {
  nodes: readonly GNode[];
  byId: ReadonlyMap<string, GNode>;
  neighbors: NeighborMap;
  colorBy: ColorBy;
  revealed: ReadonlySet<string>;
  pageHref: (slug: string) => string;
  onClose: () => void;
  onClear: () => void;
  onFocus: (id: string, zoom?: boolean) => void;
  onRead: (id: string) => void;
  onToggleSources: (ids: string[]) => void;
  /** Typed relations by page id (flag `graph-relations`); absent while the snapshot carries none. */
  relations?: ReadonlyMap<string, readonly GRelation[]>;
  /** In the calm shell the colour dots sit on the right edge: the card keeps clear of them. */
  clearOfEdge?: boolean;
  /** The theme disc holds the bottom-right corner, so the card starts left of it */
  clearOfCorner?: boolean;
  /** dock the card to the canvas's left edge, between the corner buttons, so it never covers the legend, the type strip or the page it describes (the canvas frames the pages beside it) */
  dock?: "left";
}

function Row({ n, colorBy, onGo, children }: { n: GNode; colorBy: ColorBy; onGo: () => void; children?: React.ReactNode }) {
  return (
    <li>
      <button type="button" className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-sm hover:bg-accent" onClick={onGo}>
        <NodeSwatch type={n.type} color={swatchColor(n, colorBy)} />
        <span className="min-w-0 flex-1 truncate">{n.title || n.id}</span>
        {children}
      </button>
    </li>
  );
}

/** The selected page(s): what it is, its summary, and (collapsed) its partition, connections and properties. */
/** A quiet star beside the title: a button to toggle, or (share build, read-only) only the mark when the page is a favorite. */
function FavoriteControl({ id }: { id: string }) {
  const on = useFavorites((s) => s.slugs.has(id));
  const C = LINE_COPY.favorites;
  const icon = <Star aria-hidden className={cn("size-4", on && "text-foreground")} strokeWidth={1.6} />;
  const caps = useCapabilities();
  if (!caps.favoriteToggle) return on && caps.favoriteMark ? <span role="img" aria-label={C.mark} className="mt-0.5 text-muted-foreground"><Star aria-hidden className="size-4" strokeWidth={1.6} /></span> : null;
  return (
    <button
      type="button"
      aria-label={C.toggle(on)}
      aria-pressed={on}
      title={C.toggle(on)}
      className="mt-0.5 grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => void useFavorites.getState().toggle(id)}
    >
      {icon}
    </button>
  );
}

/** The lock beside the star: steps none -> structure -> content -> none; on the share build or another KB's page only the
 *  mark of a protected page. */
function ProtectControl({ id, readOnly }: { id: string; readOnly?: boolean }) {
  const level = useProtect((s) => s.levels[id]);
  const caps = useCapabilities();
  const C = LINE_COPY.protect;
  const Icon = level === "content" ? Lock : level === "structure" ? Shield : LockOpen;
  const icon = <Icon aria-hidden className={cn("size-4", level && "text-foreground")} strokeWidth={1.6} />;
  if (!caps.favoriteToggle || readOnly) return level ? <span role="img" aria-label={C.mark(level)} title={C.mark(level)} className="mt-0.5 text-muted-foreground">{icon}</span> : null;
  const now = level ?? "none";
  return (
    <button
      type="button"
      aria-label={C.toggle(now)}
      title={C.toggle(now)}
      data-level={now}
      className="mt-0.5 grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => void useProtect.getState().set(id, NEXT_LEVEL[now])}
    >
      {icon}
    </button>
  );
}

export function Inspector(p: Props) {
  const { nodes } = p;
  if (!nodes.length) return null;
  return (
    <aside
      aria-label="Selected page"
      data-dock={p.dock === "left" ? "details" : undefined}
      className={cn(
        "pointer-events-auto absolute z-20 flex flex-col rounded-lg border bg-card text-card-foreground shadow-[var(--shadow)]",
        p.dock === "left"
          ? "left-3.5 top-[4.5rem] max-h-[calc(100%-9rem)] w-[min(22rem,calc(100%-1.75rem))]"
          : cn("bottom-3 max-h-[62%] w-[min(24rem,calc(100%-1.5rem))] max-sm:left-3 max-sm:w-auto", p.clearOfCorner ? "right-[4.5rem]" : p.clearOfEdge ? "right-11" : "right-3"),
      )}
    >
      <Button variant="ghost" size="icon" className="absolute right-1 top-1 size-7" aria-label="Close details" onClick={p.onClose}>
        <X aria-hidden />
      </Button>
      {nodes.length > 1 ? <Many {...p} /> : <One {...p} n={nodes[0] as GNode} />}
    </aside>
  );
}

function Many({ nodes, byId: _b, colorBy, onFocus, onClear }: Props) {
  return (
    <div className="flex flex-col gap-2 overflow-y-auto p-3 pr-9">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">Selection</div>
      <h2 className="text-base font-semibold">{nodes.length} pages selected</h2>
      <Button variant="secondary" size="sm" className="self-start" onClick={onClear}>
        Clear selection
      </Button>
      <ul>
        {nodes.slice(0, NB_MAX).map((n) => (
          <Row key={n.id} n={n} colorBy={colorBy} onGo={() => onFocus(n.id, false)} />
        ))}
      </ul>
      {nodes.length > NB_MAX && <p className="text-xs text-muted-foreground">…and {nodes.length - NB_MAX} more</p>}
    </div>
  );
}

function One({ n, byId, neighbors, colorBy, revealed, pageHref, onFocus, onRead, onToggleSources, relations }: Props & { n: GNode }) {
  const host = useToolHost();
  const typed = useFlag("graph-relations") && !!relations;
  const groups = useMemo(() => (typed && relations ? relationGroups(n.id, relations, byId, degreeOf) : []), [typed, relations, n.id, byId]);
  const nbs = useMemo(
    () =>
      (neighbors.get(n.id) ?? [])
        .map((id) => byId.get(id))
        .filter((m): m is GNode => !!m)
        .sort((a, b) => degreeOf(b) - degreeOf(a)),
    [neighbors, byId, n.id],
  );
  const sources = n.layer === "source" ? [] : sourcesOf(n.id, neighbors, byId);
  const sourcesOn = sources.length > 0 && sources.every((s) => revealed.has(s));
  const part = partOf(n);
  const book = bookOf(n);
  const pct = book && book.content ? Math.round((100 * book.done) / book.content) : 0;
  const layerLabel = n.layer ? LAYER_LABEL[n.layer as Layer]?.replace(/s$/, "").toLowerCase() ?? n.layer : "";
  return (
    <div className="flex flex-col gap-2.5 overflow-y-auto p-3 pr-9">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <NodeSwatch type={n.type} color={swatchColor(n, colorBy)} />
        <span>{layerLabel ? `${layerLabel} · ${n.type}` : n.type}</span>
        {n.depth && <Badge variant="primary">{n.depth}</Badge>}
        {n.maturity && <Badge>{n.maturity}</Badge>}
        {n.year ? <span>{n.year}</span> : null}
        {part?.pages && <span>pp. {part.pages.replace("-", "–")}</span>}
        {n.areas.slice(0, 3).map((a) => (
          <span key={a}>#{a}</span>
        ))}
      </div>
      <div className="flex items-start gap-1.5">
        <h2 className="min-w-0 flex-1 text-base font-semibold leading-snug">{n.title || n.id}</h2>
        <ProtectControl id={n.id} readOnly={!!host.foreignKb?.(n.id)} />
        <FavoriteControl id={n.id} />
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" onClick={() => onRead(n.id)}>
          Read
        </Button>
        <Button asChild variant="secondary" size="sm">
          <a href={pageHref(n.id)}>Open in Pages</a>
        </Button>
        <Button variant="secondary" size="sm" onClick={() => onFocus(n.id)}>
          Centre
        </Button>
        {sources.length > 0 && (
          <Button variant="secondary" size="sm" aria-pressed={sourcesOn} onClick={() => onToggleSources(sources)}>
            {sourcesOn ? "Hide" : "See"} sources ({sources.length})
          </Button>
        )}
        {!host.foreignKb?.(n.id) && (
          <Button asChild variant="ghost" size="sm">
            <a href={obsidianUri(n.path || `wiki/${n.id}.md`)}>Obsidian</a>
          </Button>
        )}
      </div>
      <p className={n.preview ? "text-sm leading-relaxed" : "text-sm text-muted-foreground"}>
        {n.preview || "No summary yet: this page is still a stub."}
      </p>
      {part?.book && byId.get(part.book) && (
        <details className="rounded-md border px-2 py-1" open>
          <summary className="cursor-pointer text-sm font-medium">Part of</summary>
          <ul>
            <Row n={byId.get(part.book) as GNode} colorBy={colorBy} onGo={() => onFocus(part.book, false)} />
          </ul>
        </details>
      )}
      {book && (
        <details className="rounded-md border px-2 py-1">
          <summary className="cursor-pointer text-sm font-medium">
            Partition · {book.done}/{book.content} pp · {pct}%
          </summary>
          <div className="my-1.5 h-1.5 overflow-hidden rounded bg-secondary" aria-hidden>
            <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
          </div>
          <ul>
            {book.parts
              .filter((q) => q.status !== "skip")
              .map((q) => {
                const m = q.slug ? byId.get(q.slug) : undefined;
                const pages = `p.${q.start}–${q.end}`;
                return m ? (
                  <Row key={q.start} n={{ ...m, title: q.title }} colorBy={colorBy} onGo={() => onFocus(m.id, false)}>
                    <small className="text-muted-foreground">
                      {pages} · {q.status}
                    </small>
                  </Row>
                ) : (
                  <li key={q.start} className="flex gap-2 px-1.5 py-1 text-sm text-muted-foreground">
                    <span className="min-w-0 flex-1 truncate">{q.title}</span>
                    <small>{pages}</small>
                  </li>
                );
              })}
          </ul>
        </details>
      )}
      <details className="rounded-md border px-2 py-1">
        <summary className="cursor-pointer text-sm font-medium">
          Connected pages · {n.inDegree}↘ {n.outDegree}↗
        </summary>
        {typed ? (
          groups.length ? (
            groups.map((g) => (
              <details key={`${n.id}:${g.kind}`} open={!g.computed} className="py-0.5">
                <summary className="cursor-pointer px-1.5 py-1 text-sm">
                  {g.kind} · {g.rows.length}
                  {g.computed && <span className="text-muted-foreground"> · computed</span>}
                </summary>
                <ul>
                  {g.rows.slice(0, NB_MAX).map(({ page, note }) => (
                    <li key={page.id}>
                      <button
                        type="button"
                        className="flex w-full flex-col rounded px-1.5 py-1 text-left text-sm hover:bg-accent"
                        title={note || undefined}
                        onClick={() => onFocus(page.id, false)}
                      >
                        <span className="flex w-full items-center gap-2">
                          <NodeSwatch type={page.type} color={swatchColor(page, colorBy)} />
                          <span className="min-w-0 flex-1 truncate">{page.title || page.id}</span>
                        </span>
                        {note && <span className="line-clamp-2 pl-5 text-xs text-muted-foreground">{note}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
                {g.rows.length > NB_MAX && <p className="pb-1 text-xs text-muted-foreground">…and {g.rows.length - NB_MAX} more</p>}
              </details>
            ))
          ) : (
            <p className="py-1 text-sm text-muted-foreground">No links yet.</p>
          )
        ) : (
          <>
            {nbs.length ? (
              <ul>
                {nbs.slice(0, NB_MAX).map((m) => (
                  <Row key={m.id} n={m} colorBy={colorBy} onGo={() => onFocus(m.id, false)} />
                ))}
              </ul>
            ) : (
              <p className="py-1 text-sm text-muted-foreground">No links yet.</p>
            )}
            {nbs.length > NB_MAX && <p className="pb-1 text-xs text-muted-foreground">…and {nbs.length - NB_MAX} more: open the page to see all.</p>}
          </>
        )}
      </details>
      <details className="rounded-md border px-2 py-1">
        <summary className="cursor-pointer text-sm font-medium">Properties</summary>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 py-1 text-xs">
          {Object.entries(n.properties).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="break-words">
                {/^https?:\/\//i.test(v) ? (
                  <a className="text-primary underline" href={v} target="_blank" rel="noopener noreferrer">
                    {v}
                  </a>
                ) : (
                  v
                )}
              </dd>
            </div>
          ))}
        </dl>
      </details>
      <p className="text-xs text-muted-foreground">Double-click reads the page · E opens it in Pages · Esc closes</p>
    </div>
  );
}
