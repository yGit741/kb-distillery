import type { GLink, GNode, GraphModel } from "../types";

/**
 * Neighbour knowledge bases: pages of OTHER knowledge bases that are close in meaning to pages of this one (the
 * engine's search/near.py, from the card vectors). The near file of a knowledge base lists, per page, its closest
 * pages elsewhere; the graph draws them beside this knowledge base's own pages, one region per knowledge base.
 */
export interface NearHit {
  kb: string;
  slug: string;
  title: string;
  type: string;
  /** cosine similarity, 0..1 */
  sim: number;
}

export interface NearFile {
  kb: string;
  model?: string | null;
  k: number;
  floor: number;
  kbs: Record<string, { name: string; owner?: string }>;
  pages: Record<string, NearHit[]>;
}

/** A page of another knowledge base, enough to draw it before its own near file is loaded. */
export type NearRef = Pick<NearHit, "kb" | "slug" | "title" | "type">;

export interface NearView {
  /** hits below this are not drawn (but see MIN_SHOWN) */
  threshold: number;
  /** every page of this knowledge base brings its hits, not only the opened ones */
  global: boolean;
  /** ids of this knowledge base's pages whose neighbours were asked for */
  seeds: readonly string[];
  /** pages of other knowledge bases that were opened up (double click) */
  expanded: readonly NearRef[];
}

/** The type every neighbour page is drawn with: one legend row, always shown while neighbours are on. */
export const NEAR_TYPE = "neighbour";
/** A page that was opened by hand shows at least its best few hits, whatever the threshold. */
export const MIN_SHOWN = 3;
export const DEFAULT_THRESHOLD = 0.75;

export const foreignId = (kb: string, slug: string): string => `${kb}:${slug}`;

/**
 * Whose neighbours the graph offers, from the knowledge bases picked for it (`?kbs=`): "" is the server's own (none
 * picked), an id the one other knowledge base being viewed, null nobody's (nothing shown, or several share the canvas).
 */
export function nearTarget(kbs: readonly string[], noneShown = false): string | null {
  if (noneShown || kbs.length > 1) return null;
  return kbs[0] ?? "";
}

export interface NearKb {
  id: string;
  name: string;
  owner: string;
  /** its pages on the graph */
  count: number;
}

export interface NearScene {
  model: GraphModel;
  /** the pages of other knowledge bases on the graph, by node id */
  foreign: ReadonlyMap<string, NearRef>;
  kbs: NearKb[];
  /** similarity links drawn */
  links: number;
}

const slugOf = (n: GNode): string => n.slug ?? n.id;

const kept = (hits: readonly NearHit[] | undefined, threshold: number, min: number): NearHit[] =>
  (hits ?? []).filter((h, i) => h.sim >= threshold || i < min);

/** This knowledge base's pages with their knowledge base named, built once per model (the canvas keys on identity). */
const ownCache = new WeakMap<GraphModel, Map<string, GNode[]>>();
function ownNodes(model: GraphModel, kb: string): GNode[] {
  let byKb = ownCache.get(model);
  if (!byKb) ownCache.set(model, (byKb = new Map()));
  let nodes = byKb.get(kb);
  if (!nodes) byKb.set(kb, (nodes = model.nodes.map((n) => ({ ...n, kb }))));
  return nodes;
}

/**
 * The graph with the neighbour pages on it. `home` is this knowledge base's near file, `files` the near files of
 * the knowledge bases whose pages were opened up (a missing one adds nothing until it arrives).
 */
export function nearScene(model: GraphModel, home: NearFile, files: ReadonlyMap<string, NearFile>, view: NearView, homeName = home.kb): NearScene {
  const own = ownNodes(model, home.kb);
  const ownBySlug = new Map(own.map((n) => [slugOf(n), n] as const));
  const ownIds = new Set(own.map((n) => n.id));
  const names = new Map<string, { name: string; owner?: string }>();
  const learn = (f: NearFile) => {
    for (const [id, k] of Object.entries(f.kbs)) if (!names.has(id)) names.set(id, k);
  };
  learn(home);
  for (const f of files.values()) learn(f);

  const foreign = new Map<string, NearRef>();
  const links = new Map<string, GLink & { sim: number }>();
  const link = (a: string, b: string, sim: number) => {
    if (a === b) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    const had = links.get(key);
    if (!had || had.sim < sim) links.set(key, { source: a, target: b, kind: "related", rel: "near", sim });
  };
  /** the node id a hit lands on: a page of this knowledge base, or a neighbour page (added) */
  const land = (h: NearRef): string | null => {
    if (h.kb === home.kb) return ownBySlug.get(h.slug)?.id ?? null;
    const id = foreignId(h.kb, h.slug);
    if (!foreign.has(id)) foreign.set(id, { kb: h.kb, slug: h.slug, title: h.title, type: h.type });
    return id;
  };
  const bring = (from: string, hits: readonly NearHit[]) => {
    for (const h of hits) {
      const to = land(h);
      if (to) link(from, to, h.sim);
    }
  };

  if (view.global) for (const n of own) bring(n.id, kept(home.pages[slugOf(n)], view.threshold, 0));
  for (const id of view.seeds) {
    const n = ownIds.has(id) ? own.find((o) => o.id === id) : undefined;
    if (n) bring(n.id, kept(home.pages[slugOf(n)], view.threshold, MIN_SHOWN));
  }
  for (const ref of view.expanded) {
    if (ref.kb === home.kb) continue;
    const id = land(ref)!;
    bring(id, kept(files.get(ref.kb)?.pages[ref.slug], view.threshold, MIN_SHOWN));
  }

  const degree = new Map<string, number>();
  for (const l of links.values()) {
    degree.set(l.source, (degree.get(l.source) ?? 0) + 1);
    degree.set(l.target, (degree.get(l.target) ?? 0) + 1);
  }
  const count = new Map<string, number>();
  const nodes: GNode[] = [...foreign].map(([id, r]) => {
    count.set(r.kb, (count.get(r.kb) ?? 0) + 1);
    const kbName = names.get(r.kb)?.name ?? r.kb;
    return {
      id,
      slug: r.slug,
      kb: r.kb,
      title: r.title,
      label: r.title,
      type: NEAR_TYPE,
      layer: "concept",
      areas: [kbName],
      depth: "",
      maturity: "",
      added: "",
      changed: "",
      path: "",
      preview: `${kbName}${r.type ? ` · ${r.type}` : ""}`,
      properties: { "knowledge base": kbName, ...(r.type ? { "page type": r.type } : {}) },
      inDegree: degree.get(id) ?? 0,
      outDegree: 0,
    } as GNode;
  });
  const kbs: NearKb[] = [...count]
    .map(([id, n]) => ({ id, name: names.get(id)?.name ?? id, owner: names.get(id)?.owner ?? "", count: n }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return {
    model: {
      ...model,
      nodes: [...own, ...nodes],
      links: [...model.links, ...links.values()],
      kbs: [{ id: home.kb, name: homeName, active: true }, ...kbs.map((k) => ({ id: k.id, name: k.name, active: false }))],
      kbLayout: "around",
    },
    foreign,
    kbs,
    links: links.size,
  };
}

/** How many pages of other knowledge bases a threshold would bring in the global view (the slider's read-out). */
export function countAbove(home: NearFile, threshold: number): number {
  const seen = new Set<string>();
  for (const hits of Object.values(home.pages)) for (const h of hits) if (h.sim >= threshold) seen.add(foreignId(h.kb, h.slug));
  return seen.size;
}

/** The best similarity in a near file: the top of the slider. */
export function bestSim(home: NearFile): number {
  let best = 0;
  for (const hits of Object.values(home.pages)) if (hits[0] && hits[0].sim > best) best = hits[0].sim;
  return best;
}

export const percent = (sim: number): string => `${Math.round(sim * 100)}%`;
