import type { StyleSpec } from "@/api";
import type { ViewSpecV1 } from "../shell/corners/viewSpec";
import { LINE_COPY } from "../shell/copy";
import { LINK_KINDS, planStyle } from "../shell/shape";
import type { ColorBy, SizeBy } from "../style";
import { centrality, cliques, communities, cutsAndBridges, kCore, top, within, type Centrality } from "./algos";
import type { GLink, GNode } from "../types";

/**
 * The layer model (flag graph-intent): a view is an ordered stack of layers, each one a show, hide or style applied to
 * a subgraph. Pure types and helpers, no React. `evaluate` folds a stack onto the graph's existing knobs.
 */

export type Op = ">=" | ">" | "<=" | "<" | "=";

/** One condition on pages. All conditions of a subgraph must hold. */
export type NodeCond =
  | { t: "type"; value: string | string[] }
  | { t: "degree"; op: Op; n: number }
  | { t: "hops"; of: string; n: number }
  | { t: "name"; slugs: string[] }
  | { t: "text"; phrase: string }
  | { t: "favorite" }
  /** Favorite Focus: the favorites and the fewest pages that join them (a short tree over the links), per part of the graph. */
  | { t: "favoriteFocus" }
  /** Pages close in meaning to `phrase`. `slugs` is the answer of the meaning service (filled in before the layer is applied, see meaning.ts); `slug` marks "similar to this": the page whose own card asked. */
  | { t: "about"; phrase: string; slug?: string; slugs?: string[] }
  | { t: "inArea"; area: string }
  | { t: "createdWithin"; days: number }
  | { t: "linkedFromType"; type: string }
  /** Pages on a path of at most `n` hops between two pages. */
  | { t: "paths"; a: string; b: string; n: number }
  /** Pages on a shortest path between two pages, over every link (flag graph-algos); `all`: every shortest path. */
  | { t: "shortest"; a: string; b: string; all?: boolean }
  /** Pages linked to both pages (flag graph-algos). */
  | { t: "common"; a: string; b: string }
  /** A connected component of the drawn pages: the one holding `of`, else the `rank`-th largest (1 = largest). */
  | { t: "component"; of?: string; rank?: number }
  /** Pages in a maximal clique of at least `min` drawn pages (flag graph-algos). */
  | { t: "clique"; min: number }
  /** The k-core of the drawn pages: what stays when every page with fewer than `k` links is taken away, repeatedly. */
  | { t: "core"; k: number }
  /** Cut vertices of the drawn pages: taking one away splits its part of the graph. */
  | { t: "cut" }
  /** Pages at either end of a bridge: a drawn link whose removal splits the graph. */
  | { t: "bridge" }
  /** The `n` drawn pages that score highest on a centrality. */
  | { t: "top"; by: Centrality; n: number }
  /** A community of the drawn pages (Louvain): the one holding `of`, else the `rank`-th largest. */
  | { t: "community"; of?: string; rank?: number }
  /** Pages with (or, `exists: false`, without) a link of this type. */
  | { t: "hasEdge"; type: string; exists?: false }
  | { t: "mentionedIn"; chat: string }
  | { t: "not"; cond: NodeCond }
  | { t: "all" };

/** In `hops.of`: the favorites as a whole, and the page in focus (filled in before the layer is applied). */
export const FAVORITES = "$favorites";
export const FOCUS = "$focus";

/** One condition on links. */
export type EdgeCond =
  | { t: "type"; value: string }
  | { t: "direction"; value: "in" | "out" | "both" }
  | { t: "endpoints"; slugs: string[] }
  | { t: "count"; op: Op; n: number }
  | { t: "all" };

export interface Subgraph {
  nodes?: NodeCond[];
  edges?: EdgeCond[];
}

export interface LayerStyle {
  /** "topic" (flag ui.embedding-views) is a view of its own, never a layer colour */
  color?: Exclude<ColorBy, "topic"> | { by: string };
  size?: SizeBy | { by: string };
  width?: "thin" | "normal" | "thick" | { by: string };
  label?: string;
}

export interface Layer {
  id: string;
  kind: "show" | "hide" | "style";
  target: "nodes" | "edges";
  subgraph: Subgraph;
  style?: LayerStyle;
  /** Nodes layers (flag graph-algos): also the pages this many drawn links away from the ones kept ("and their
   * neighbours"). */
  expand?: number;
  /** Plain words for the chip; `describe` fills it in when empty. */
  text: string;
  /** A V1 pinned view carried as one layer: applying it reuses `applySpec`. */
  legacy?: ViewSpecV1;
}

export interface ViewStack {
  v: 2;
  layers: Layer[];
}

export const EMPTY_STACK: ViewStack = { v: 2, layers: [] };

let counter = 0;
/** A fresh layer id. */
export const newLayerId = (): string => `L${++counter}`;

export function makeLayer(kind: Layer["kind"], target: Layer["target"], subgraph: Subgraph, text = "", extra: Partial<Pick<Layer, "style" | "legacy">> = {}): Layer {
  return { id: newLayerId(), kind, target, subgraph, text, ...extra };
}

// ---- operations (pure)
const isStyle = (l: Layer) => l.kind === "style";

/** `>`: the show/hide layers are replaced, the style layers stay. */
export const replace = (vs: ViewStack, layers: Layer[]): ViewStack => ({ v: 2, layers: [...vs.layers.filter(isStyle), ...layers] });

/** `>+`: the new layers go on top; a later layer wins on conflict. */
export const stack = (vs: ViewStack, layers: Layer[]): ViewStack => ({ v: 2, layers: [...vs.layers, ...layers] });

const norm = (s: string) => s.trim().toLowerCase();

/** `>-`: the first layer whose id or chip text matches goes; no match returns the same stack. */
export function remove(vs: ViewStack, textOrId: string): ViewStack {
  const k = norm(textOrId);
  const i = vs.layers.findIndex((l) => l.id === textOrId || norm(l.text) === k || norm(describe(l)) === k);
  return i < 0 ? vs : { v: 2, layers: vs.layers.filter((_, j) => j !== i) };
}

/** Change one layer where it stands (the chip's popover). */
export const update = (vs: ViewStack, id: string, layer: Layer): ViewStack => ({ v: 2, layers: vs.layers.map((l) => (l.id === id ? layer : l)) });

// ---- words
const linksWord = (n: number) => `${n} link${n === 1 ? "" : "s"}`;
const OP_WORDS: Record<Op, (n: number) => string> = {
  ">=": (n) => `at least ${linksWord(n)}`,
  ">": (n) => `more than ${linksWord(n)}`,
  "<=": (n) => `at most ${linksWord(n)}`,
  "<": (n) => `fewer than ${linksWord(n)}`,
  "=": (n) => `exactly ${linksWord(n)}`,
};

export function describeNodeCond(c: NodeCond): string {
  switch (c.t) {
    case "type":
      return `type ${Array.isArray(c.value) ? c.value.join(" or ") : c.value}`;
    case "degree":
      return OP_WORDS[c.op](c.n);
    case "hops":
      return `within ${c.n} hop${c.n === 1 ? "" : "s"} of ${c.of === FAVORITES ? "favorites" : c.of === FOCUS ? "this page" : c.of}`;
    case "paths":
      return `paths between ${c.a} and ${c.b} up to ${c.n} hops`;
    case "shortest":
      return `${c.all ? "all shortest paths" : "shortest path"} between ${c.a} and ${c.b}`;
    case "common":
      return `common neighbours of ${c.a} and ${c.b}`;
    case "component":
      return c.of ? `the component of ${c.of}` : !c.rank || c.rank === 1 ? "the largest component" : `component ${c.rank} by size`;
    case "clique":
      return `in a clique of ${c.min}+`;
    case "core":
      return `the ${c.k}-core`;
    case "cut":
      return "cut vertices";
    case "bridge":
      return "bridge ends";
    case "top":
      return `top ${c.n} by ${c.by}`;
    case "community":
      return c.of ? `the community of ${c.of}` : !c.rank || c.rank === 1 ? "the largest community" : `community ${c.rank} by size`;
    case "hasEdge":
      return c.exists === false ? `without a ${c.type} link` : `with a ${c.type} link`;
    case "mentionedIn":
      return `mentioned in chat "${c.chat}"`;
    case "not":
      return `not ${describeNodeCond(c.cond)}`;
    case "name":
      return c.slugs.join(", ");
    case "text":
      return `mentioning "${c.phrase}"`;
    case "favorite":
      return "favorites";
    case "favoriteFocus":
      return "favorites and the pages that join them";
    case "about":
      return `about "${c.phrase}"`;
    case "inArea":
      return `in area ${c.area}`;
    case "createdWithin":
      return `added in the last ${c.days} day${c.days === 1 ? "" : "s"}`;
    case "linkedFromType":
      return `linked from a ${c.type}`;
    case "all":
      return "all pages";
  }
}

export function describeEdgeCond(c: EdgeCond): string {
  switch (c.t) {
    case "type":
      return `${c.value} links`;
    case "direction":
      return c.value === "both" ? "either direction" : c.value === "in" ? "incoming" : "outgoing";
    case "endpoints":
      return `between ${c.slugs.join(" and ")}`;
    case "count":
      return `${OP_WORDS[c.op](c.n).replace(/ links?$/, "")} between a pair`;
    case "all":
      return "all links";
  }
}

const styleWord = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" && "by" in v ? `by ${String((v as { by: string }).by)}` : "");

/** Plain words for a layer: its own text when it has one. */
export function describe(layer: Layer): string {
  if (layer.text.trim()) return layer.text;
  const target = layer.target === "nodes" ? "pages" : "links";
  const conds = layer.target === "nodes" ? (layer.subgraph.nodes ?? []).map(describeNodeCond) : (layer.subgraph.edges ?? []).map(describeEdgeCond);
  if (layer.kind === "style") {
    const s = layer.style ?? {};
    const parts = [s.color !== undefined && `colour ${styleWord(s.color)}`, s.size !== undefined && `size ${styleWord(s.size)}`, s.width !== undefined && `width ${styleWord(s.width)}`, s.label && `label ${s.label}`].filter(Boolean);
    const head = `Style ${target}${parts.length ? `: ${parts.join(", ")}` : ""}`;
    return conds.length ? `${head} for ${conds.join(", ")}` : head;
  }
  const verb = layer.kind === "show" ? "Show" : "Hide";
  return conds.length ? `${verb} ${target}: ${conds.join(", ")}` : `${verb} all ${target}`;
}

// ---- V1 pinned views
/** A V1 pinned view as one `show` layer: its name is the chip, its spec rides along and applies through `applySpec`. */
export function fromViewSpecV1(spec: ViewSpecV1, name: string): ViewStack {
  return { v: 2, layers: [makeLayer("show", "nodes", {}, name.trim() || "Pinned view", { legacy: spec })] };
}

// ---- evaluation
export interface EvalGraph {
  nodes: readonly GNode[];
  links: readonly Pick<GLink, "source" | "target" | "kind">[];
  /** Page ids marked favorite; absent while favorites are not loaded. */
  favorites?: ReadonlySet<string>;
  /** The pages the screen draws before any layer (its type filter); a hide with no show before it takes from these,
   * never from every page: "hide orphans" must not draw the sources a Concepts view hides. Links are counted to
   * these pages only (degree, orphans, hubs). Absent: every page. */
  drawn?: ReadonlySet<string>;
  now?: number;
}

/** The knobs a stack may change (a patch for the graph store). */
export interface KnobPatch {
  colorBy?: ColorBy;
  sizeBy?: SizeBy;
  layoutMode?: "free" | "anchored";
}

export interface LegendRow {
  /** Which layer the row comes from. */
  id: string;
  group: "pages" | "links";
  label: string;
}

export interface Evaluation {
  /** The pages drawn; null = no restriction. */
  nodeIds: Set<string> | null;
  /** Link kinds of the canvas drawn off. */
  hiddenLinkKinds: Set<string>;
  patch: KnobPatch;
  /** Conditions and clauses the graph cannot evaluate or draw yet, with the reason: never dropped silently. */
  skipped: string[];
  legend: LegendRow[];
  /** Colour by community or component (flag graph-algos): each drawn page's group, for the canvas (the store sets it
   * when the stack is drawn or previewed, never while a chat or a count evaluates the stack). */
  groups?: { by: "community" | "component"; of: Map<string, number> };
  /** The links of a shortest path the stack shows (flag graph-algos), in order from its first page; only links whose
   * two pages are kept. The canvas draws them bold and brings in a page on them the view hides. */
  pathLinks?: [string, string][];
}

// the structure measures of a graph and its drawn pages, kept while both stay the same objects (a preview per keystroke
// must not redo a betweenness of a thousand pages)
const ALL_DRAWN = {};
const STRUCTURE = new WeakMap<object, WeakMap<object, Map<string, unknown>>>();
function remember<T>(graph: EvalGraph, key: string, make: () => T): T {
  const byLinks = STRUCTURE.get(graph.links) ?? STRUCTURE.set(graph.links, new WeakMap()).get(graph.links)!;
  const drawnKey = graph.drawn ?? ALL_DRAWN;
  const memo = byLinks.get(drawnKey) ?? byLinks.set(drawnKey, new Map()).get(drawnKey)!;
  if (!memo.has(key)) memo.set(key, make());
  return memo.get(key) as T;
}

const cmp = (v: number, op: Op, n: number) => (op === ">=" ? v >= n : op === ">" ? v > n : op === "<=" ? v <= n : op === "<" ? v < n : v === n);

function adjacency(links: EvalGraph["links"]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    let s = adj.get(a);
    if (!s) adj.set(a, (s = new Set()));
    s.add(b);
  };
  for (const l of links) {
    if (l.source === l.target) continue;
    add(l.source, l.target);
    add(l.target, l.source);
  }
  return adj;
}

/** Pages within `n` hops of `from` (itself included), over links in either direction. */
export function withinHops(adj: ReadonlyMap<string, ReadonlySet<string>>, from: string, n: number): Set<string> {
  const seen = new Set([from]);
  let edge = [from];
  for (let d = 0; d < n && edge.length; d++) {
    const next: string[] = [];
    for (const id of edge)
      for (const o of adj.get(id) ?? [])
        if (!seen.has(o)) {
          seen.add(o);
          next.push(o);
        }
    edge = next;
  }
  return seen;
}

/**
 * The pages on a shortest path from `a` to `b` (breadth first, links both ways): every page on any shortest path with
 * `all`, else one path. Empty when no path joins them.
 */
export function shortestPaths(adj: ReadonlyMap<string, ReadonlySet<string>>, a: string, b: string, all = false): Set<string> {
  return shortestRoute(adj, a, b, all).ids;
}

/**
 * The shortest path(s) from `a` to `b` as pages and as the links between them: one path's links run in order from
 * `a` to `b`; with `all`, every link on some shortest path, nearest `a` first. Empty when no path joins them.
 */
export function shortestRoute(adj: ReadonlyMap<string, ReadonlySet<string>>, a: string, b: string, all = false): { ids: Set<string>; links: [string, string][] } {
  if (a === b) return { ids: new Set([a]), links: [] };
  const da = distances(adj, a, Infinity);
  const target = da.get(b);
  if (target === undefined) return { ids: new Set(), links: [] };
  if (all) {
    const db = distances(adj, b, Infinity);
    const on = (id: string) => (da.get(id) ?? Infinity) + (db.get(id) ?? Infinity) === target;
    const ids = new Set([...da.keys()].filter(on));
    const links: [string, string][] = [];
    for (const u of [...ids].sort((x, y) => da.get(x)! - da.get(y)! || x.localeCompare(y)))
      for (const v of [...(adj.get(u) ?? [])].sort()) if (ids.has(v) && da.get(v) === da.get(u)! + 1) links.push([u, v]);
    return { ids, links };
  }
  // one path: walk back from b along strictly decreasing distance (the first neighbour found, so it is stable)
  const order = [b];
  let at = b;
  for (let d = target; d > 0; d--) {
    const prev = [...(adj.get(at) ?? [])].sort().find((o) => da.get(o) === d - 1)!;
    order.push(prev);
    at = prev;
  }
  order.reverse();
  return { ids: new Set(order), links: order.slice(1).map((id, i) => [order[i]!, id]) };
}

/**
 * Favorite Focus: the smallest set of links found that joins the pages `marked`, with every page on those links. Per
 * part of the graph: start from one marked page, then again and again bring in the nearest marked page by a shortest
 * path to what is already joined (the shortest-path heuristic for a Steiner tree: at most twice the fewest links).
 * A marked page no link reaches stays, alone. Stable: pages are taken in id order.
 */
export function joinTree(adj: ReadonlyMap<string, ReadonlySet<string>>, marked: Iterable<string>): { ids: Set<string>; links: [string, string][] } {
  const left = new Set([...marked].sort());
  const ids = new Set<string>();
  const links: [string, string][] = [];
  while (left.size) {
    const start = left.values().next().value as string;
    left.delete(start);
    const tree = new Set([start]);
    for (;;) {
      // breadth first from the whole tree at once: the first marked page met is the nearest one
      const from = new Map<string, string | null>([...tree].map((id) => [id, null]));
      const queue = [...tree].sort();
      let found: string | undefined;
      for (let i = 0; i < queue.length && !found; i++) {
        for (const o of [...(adj.get(queue[i]!) ?? [])].sort()) {
          if (from.has(o)) continue;
          from.set(o, queue[i]!);
          if (left.has(o)) {
            found = o;
            break;
          }
          queue.push(o);
        }
      }
      if (!found) break;
      left.delete(found);
      for (let at = found; ; ) {
        const prev = from.get(at);
        if (prev == null) break;
        tree.add(at);
        links.push([prev, at]);
        at = prev;
      }
    }
    tree.forEach((id) => ids.add(id));
  }
  return { ids, links };
}

/** The connected components of the pages `inside` (links with both ends inside), largest first, ties by first id. */
export function components(adj: ReadonlyMap<string, ReadonlySet<string>>, inside: Iterable<string>): string[][] {
  const left = new Set(inside);
  const out: string[][] = [];
  for (const start of [...left].sort()) {
    if (!left.has(start)) continue;
    const comp = [start];
    left.delete(start);
    for (let i = 0; i < comp.length; i++)
      for (const o of adj.get(comp[i]!) ?? [])
        if (left.has(o)) {
          left.delete(o);
          comp.push(o);
        }
    out.push(comp);
  }
  return out.sort((x, y) => y.length - x.length);
}

/** Hops from `from` to every page within `max` hops, over links in either direction. */
function distances(adj: ReadonlyMap<string, ReadonlySet<string>>, from: string, max: number): Map<string, number> {
  const dist = new Map([[from, 0]]);
  let edge = [from];
  for (let d = 1; d <= max && edge.length; d++) {
    const next: string[] = [];
    for (const id of edge)
      for (const o of adj.get(id) ?? [])
        if (!dist.has(o)) {
          dist.set(o, d);
          next.push(o);
        }
    edge = next;
  }
  return dist;
}

/** The graph kinds (`MENTIONS`) and the canvas kinds (`wikilink`) a layer's link type may name. */
function linkKindsOf(value: string, present: ReadonlySet<string>): string[] | null {
  const mapped = LINK_KINDS[value.toUpperCase()];
  if (mapped) return [...mapped];
  const k = value.toLowerCase();
  return present.has(k) ? [k] : null;
}

const toStyleSpec = (s: LayerStyle): StyleSpec => {
  const spec: StyleSpec = { hide_edge_kinds: [], hide_labels: [] };
  const by = (v: { by: string }) => (v.by === "degree" ? ({ by: "degree" } as const) : ({ by: "prop", name: v.by } as const));
  if (s.color && typeof s.color === "object") spec.colour_by = by(s.color);
  if (s.size && typeof s.size === "object") spec.size_by = by(s.size);
  return spec;
};

export function evaluate(vs: ViewStack, graph: EvalGraph): Evaluation {
  const { nodes, links } = graph;
  const all = new Set(nodes.map((n) => n.id));
  // the drawn pages and the links between them, built once on first use: the structure measures are about what is seen
  let seenAdjMemo: Map<string, Set<string>> | null = null;
  let groups: Evaluation["groups"];
  const seenAdj = () => (seenAdjMemo ??= within(adjacency(graph.links), graph.drawn ?? all));
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const adj = adjacency(links);
  // links counted the way the screen shows them: a drawn page counts its links to drawn pages ("orphans" are the pages
  // that look alone, not the few with no link at all; a blog post linked only to its hidden series is an orphan in the
  // Sources view). A page the view hides has no such context and counts all its links ("papers with more than 5 links"
  // from the Concepts view keeps its meaning)
  const seenDegree = (id: string): number => {
    const nb = adj.get(id);
    if (!nb) return 0;
    if (!graph.drawn || !graph.drawn.has(id)) return nb.size;
    let k = 0;
    for (const m of nb) if (graph.drawn.has(m)) k++;
    return k;
  };
  const now = graph.now ?? Date.now();
  const presentKinds = new Set<string>(links.map((l) => l.kind));
  const skipped: string[] = [];
  let skips = 0;
  const skip = (s: string) => {
    skips++;
    if (!skipped.includes(s)) skipped.push(s);
  };
  const pageOf = (of: string) => (byId.has(of) ? of : [...byId.values()].find((n) => n.title.toLowerCase() === of.toLowerCase())?.id);

  let cur: Set<string> | null = null;
  let hiddenKinds: Set<string> | null = null;
  let shownKinds: Set<string> | null = null;
  const patch: KnobPatch = {};
  const legend: LegendRow[] = [];
  const routes: [string, string][] = [];

  const matchNodes = (conds: NodeCond[] | undefined, label: string): Set<string> => {
    let out = new Set(all);
    // a degree on its own is judged on the drawn pages; with a page type ("papers with more than 5 links") it may reach
    // a type the view hides, which then counts all its links
    const typed = (conds ?? []).some((c) => c.t === "type");
    for (const c of conds ?? []) {
      let keep: (n: GNode) => boolean;
      switch (c.t) {
        case "all":
          continue;
        case "type": {
          const t = new Set(Array.isArray(c.value) ? c.value : [c.value]);
          keep = (n) => t.has(n.type) || t.has(n.layer);
          break;
        }
        case "degree":
          keep = (n) => (!typed && graph.drawn && !graph.drawn.has(n.id) ? false : cmp(seenDegree(n.id), c.op, c.n));
          break;
        case "hops": {
          if (c.of === FAVORITES) {
            if (!graph.favorites) {
              skip(`${label}: favorites (not loaded here yet)`);
              continue;
            }
            const near = new Set<string>();
            for (const f of graph.favorites) if (byId.has(f)) withinHops(adj, f, c.n).forEach((id) => near.add(id));
            keep = (n) => near.has(n.id);
            break;
          }
          const from = c.of === FOCUS ? undefined : pageOf(c.of);
          if (!from) {
            skip(c.of === FOCUS ? `${label}: no page is in focus` : `${label}: "${c.of}" is not a page here`);
            continue;
          }
          const near = withinHops(adj, from, c.n);
          keep = (n) => near.has(n.id);
          break;
        }
        case "paths": {
          const a = pageOf(c.a);
          const b = pageOf(c.b);
          if (!a || !b) {
            skip(`${label}: "${a ? c.b : c.a}" is not a page here`);
            continue;
          }
          const da = distances(adj, a, c.n);
          const db = distances(adj, b, c.n);
          keep = (n) => (da.get(n.id) ?? Infinity) + (db.get(n.id) ?? Infinity) <= c.n;
          break;
        }
        case "shortest":
        case "common": {
          const a = pageOf(c.a);
          const b = pageOf(c.b);
          let hit: Set<string>;
          if (!a || !b) {
            // a name that is no page answers nothing (never every page, which a hide would turn into a blank graph)
            skip(`${label}: "${a ? c.b : c.a}" is not a page here`);
            keep = () => false;
            break;
          }
          if (c.t === "shortest") {
            const r = shortestRoute(adj, a, b, !!c.all);
            hit = r.ids;
            routes.push(...r.links);
          } else {
            const nb = adj.get(b) ?? new Set<string>();
            hit = new Set([...(adj.get(a) ?? [])].filter((o) => nb.has(o)));
          }
          if (!hit.size) skip(`${label}: ${c.t === "shortest" ? "no path joins them" : "they share no neighbour"}`);
          keep = (n) => hit.has(n.id);
          break;
        }
        case "clique": {
          const r = cliques(seenAdj(), c.min);
          if (r.capped) skip(`${label}: the search stopped early (a large dense part); some cliques may be missing`);
          if (!r.pages.size) skip(`${label}: no clique of ${c.min} or more among the drawn pages`);
          keep = (n) => r.pages.has(n.id);
          break;
        }
        case "core": {
          const core = kCore(seenAdj(), c.k);
          if (!core.size) skip(`${label}: the drawn pages have no ${c.k}-core`);
          keep = (n) => core.has(n.id);
          break;
        }
        case "cut":
        case "bridge": {
          const r = cutsAndBridges(seenAdj());
          const hit = c.t === "cut" ? r.cuts : r.bridgeEnds;
          if (!hit.size) skip(`${label}: none among the drawn pages`);
          keep = (n) => hit.has(n.id);
          break;
        }
        case "top": {
          const best = top(remember(graph, `centrality:${c.by}`, () => centrality(seenAdj(), c.by)), c.n);
          if (!best.size) skip(`${label}: no drawn pages to rank`);
          keep = (n) => best.has(n.id);
          break;
        }
        case "community": {
          const groups = remember(graph, "communities", () => communities(seenAdj()));
          let rank: number | undefined;
          if (c.of) {
            const of = pageOf(c.of);
            rank = of ? groups.get(of) : undefined;
            if (rank === undefined) skip(`${label}: "${c.of}" is ${of ? "not drawn here" : "not a page here"}`);
          } else {
            rank = (c.rank ?? 1) - 1;
            const count = new Set(groups.values()).size;
            if (rank >= count) skip(`${label}: the drawn pages have ${count} communit${count === 1 ? "y" : "ies"}`);
          }
          keep = (n) => rank !== undefined && groups.get(n.id) === rank;
          break;
        }
        case "component": {
          // components of the pages drawn (as seen), over the links between them
          const comps = components(adj, graph.drawn ?? all);
          let comp: string[] | undefined;
          if (c.of) {
            const of = pageOf(c.of);
            comp = of ? comps.find((k) => k.includes(of)) : undefined;
            if (!comp) skip(`${label}: "${c.of}" is ${of ? "not drawn here" : "not a page here"}`);
          } else {
            comp = comps[(c.rank ?? 1) - 1];
            if (!comp) skip(`${label}: the drawn pages have ${comps.length} component${comps.length === 1 ? "" : "s"}`);
          }
          const s = new Set(comp ?? []);
          keep = (n) => s.has(n.id);
          break;
        }
        case "hasEdge":
          skip(`${label}: links of type ${c.type} (the types of links are not known to the canvas yet)`);
          continue;
        case "mentionedIn":
          skip(`${label}: mentioned in a chat (not available yet)`);
          continue;
        case "not": {
          const before = skips;
          const inner = matchNodes([c.cond], label);
          if (skips > before) continue;
          keep = (n) => !inner.has(n.id);
          break;
        }
        case "name": {
          const s = new Set(c.slugs);
          keep = (n) => s.has(n.id);
          break;
        }
        case "inArea":
          keep = (n) => n.areas.includes(c.area);
          break;
        case "createdWithin":
          keep = (n) => {
            const t = Date.parse(n.added);
            return Number.isFinite(t) && now - t <= c.days * 86_400_000;
          };
          break;
        case "linkedFromType": {
          const from = new Set<string>();
          for (const l of links) if (byId.get(l.source)?.type === c.type) from.add(l.target);
          keep = (n) => from.has(n.id);
          break;
        }
        case "favorite":
          if (!graph.favorites) {
            skip(`${label}: favorites (not loaded here yet)`);
            continue;
          }
          keep = (n) => graph.favorites!.has(n.id);
          break;
        case "favoriteFocus": {
          if (!graph.favorites) {
            skip(`${label}: favorites (not loaded here yet)`);
            continue;
          }
          const marked = [...graph.favorites].filter((f) => byId.has(f));
          // no favorite on this graph: say so and leave the view as it is, never a blank canvas
          if (!marked.length) {
            skip(`${label}: no favorite page yet (mark one from a page's menu)`);
            continue;
          }
          const tree = joinTree(adj, marked);
          routes.push(...tree.links);
          keep = (n) => tree.ids.has(n.id);
          break;
        }
        case "about": {
          if (!c.slugs) {
            skip(`${label}: about "${c.phrase}" (${LINE_COPY.meaningOff})`);
            continue;
          }
          const near = new Set(c.slugs);
          keep = (n) => near.has(n.id);
          break;
        }
        case "text":
          skip(`${label}: mentioning "${c.phrase}" (text search is not available yet)`);
          continue;
      }
      out = new Set([...out].filter((id) => keep(byId.get(id)!)));
    }
    return out;
  };

  for (const layer of vs.layers) {
    const label = describe(layer);
    if (layer.legacy) continue; // applied by applySpec, not by the fold
    if (layer.kind === "style") {
      const s = layer.style ?? {};
      const scoped = (layer.subgraph.nodes ?? []).some((c) => c.t !== "all") || (layer.subgraph.edges ?? []).some((c) => c.t !== "all");
      if (layer.target === "nodes") {
        // colour by community or component (flag graph-algos): the groups of the pages the screen draws before the
        // stack's own filters (the same pages every structure measure reads), handed to the store with the answer
        if (s.color === "community") groups = { by: "community", of: remember(graph, "communities", () => communities(seenAdj())) };
        if (s.color === "component") {
          groups = {
            by: "component",
            of: remember(graph, "components", () => {
              const of = new Map<string, number>();
              components(seenAdj(), seenAdj().keys()).forEach((k, i) => k.forEach((id) => of.set(id, i)));
              return of;
            }),
          };
        }
        if (s.color !== undefined || s.size !== undefined) {
          const plan = planStyle(toStyleSpec(s), nodes);
          if (typeof s.color === "string") patch.colorBy = s.color;
          if (typeof s.size === "string") patch.sizeBy = s.size;
          Object.assign(patch, plan.patch);
          plan.skipped.forEach(skip);
          if (scoped) skip(`${label}: the style applies to every page (per-page style is not drawn yet)`);
          legend.push({ id: layer.id, group: "pages", label });
        }
        if (s.label) skip(`${label}: labels (pages show their title)`);
      } else {
        if (s.width !== undefined) skip(`${label}: link width (not drawn yet)`);
        if (s.color !== undefined) skip(`${label}: link colour (not drawn yet)`);
        legend.push({ id: layer.id, group: "links", label });
      }
      continue;
    }
    if (layer.target === "nodes") {
      let m = matchNodes(layer.subgraph.nodes, label);
      // "and their neighbours": the pages up to `expand` drawn links away join the ones kept
      if (layer.expand && layer.expand > 0) {
        const seen = (id: string) => !graph.drawn || graph.drawn.has(id);
        let edge = [...m];
        const grown = new Set(m);
        for (let d = 0; d < layer.expand && edge.length; d++) {
          const next: string[] = [];
          for (const id of edge)
            for (const o of adj.get(id) ?? [])
              if (!grown.has(o) && seen(o)) {
                grown.add(o);
                next.push(o);
              }
          edge = next;
        }
        m = grown;
      }
      if (layer.kind === "show") cur = cur === null ? m : new Set([...cur, ...m]);
      else {
        const base: Set<string> = cur ?? new Set(graph.drawn ? [...graph.drawn].filter((id) => all.has(id)) : all);
        cur = new Set([...base].filter((id) => !m.has(id)));
      }
      continue;
    }
    // links: only the kind can be told apart on the canvas
    let kinds: Set<string> | "all" = "all";
    let unresolved = false;
    for (const c of layer.subgraph.edges ?? []) {
      if (c.t === "all") continue;
      if (c.t === "type") {
        const k = linkKindsOf(c.value, presentKinds);
        if (!k) {
          skip(`${label}: links of kind ${c.value} are not drawn apart`);
          unresolved = true;
          continue;
        }
        kinds = new Set([...(kinds === "all" ? [] : kinds), ...k]);
      } else {
        skip(`${label}: link ${c.t} (links are drawn off by kind only)`);
        unresolved = true;
      }
    }
    legend.push({ id: layer.id, group: "links", label });
    // a condition the canvas cannot tell apart must not widen the layer to every link
    if (unresolved && kinds === "all") continue;
    if (layer.kind === "hide") {
      const k = kinds === "all" ? presentKinds : kinds;
      hiddenKinds = new Set([...(hiddenKinds ?? []), ...k]);
      if (shownKinds) for (const x of k) shownKinds.delete(x);
    } else {
      const k = kinds === "all" ? new Set(presentKinds) : kinds;
      const allowed: Set<string> = new Set([...(shownKinds ?? []), ...k]);
      shownKinds = allowed;
      hiddenKinds = new Set([...presentKinds].filter((x) => !allowed.has(x)));
    }
  }
  const kept = cur;
  const pathLinks = routes.filter(([x, y]) => !kept || (kept.has(x) && kept.has(y)));
  return { nodeIds: cur, hiddenLinkKinds: hiddenKinds ?? new Set(), patch, skipped, legend, ...(groups ? { groups } : {}), ...(pathLinks.length ? { pathLinks } : {}) };
}

/** Legend rows from a stack alone (no graph needed): its style layers and what it does to links. */
export function legendRows(vs: ViewStack): LegendRow[] {
  return vs.layers
    .filter((l) => !l.legacy && (l.kind === "style" || l.target === "edges"))
    .map((l) => ({ id: l.id, group: l.target === "nodes" ? ("pages" as const) : ("links" as const), label: describe(l) }));
}

// ---- the main parameter a chip edits
export type MainParam =
  | { kind: "hops"; n: number }
  | { kind: "node"; value: string }
  | { kind: "edgeType"; value: string }
  | { kind: "color"; value: string };

export function mainParam(layer: Layer): MainParam | null {
  if (layer.legacy) return null;
  const h = layer.subgraph.nodes?.find((c): c is Extract<NodeCond, { t: "hops" }> => c.t === "hops");
  if (h) return { kind: "hops", n: h.n };
  const nm = layer.subgraph.nodes?.find((c): c is Extract<NodeCond, { t: "name" }> => c.t === "name");
  if (nm) return { kind: "node", value: nm.slugs.join(", ") };
  const et = layer.subgraph.edges?.find((c): c is Extract<EdgeCond, { t: "type" }> => c.t === "type");
  if (et) return { kind: "edgeType", value: et.value };
  if (typeof layer.style?.color === "string") return { kind: "color", value: layer.style.color };
  return null;
}

/** The layer with its main parameter changed; its chip words are written again from the new value. */
export function withParam(layer: Layer, p: MainParam): Layer {
  const next: Layer = { ...layer, text: "", subgraph: { ...layer.subgraph } };
  if (p.kind === "hops") next.subgraph.nodes = (layer.subgraph.nodes ?? []).map((c) => (c.t === "hops" ? { ...c, n: Math.max(1, Math.round(p.n)) } : c));
  else if (p.kind === "node") next.subgraph.nodes = (layer.subgraph.nodes ?? []).map((c) => (c.t === "name" ? { ...c, slugs: p.value.split(",").map((s) => s.trim()).filter(Boolean) } : c));
  else if (p.kind === "edgeType") next.subgraph.edges = (layer.subgraph.edges ?? []).map((c) => (c.t === "type" ? { ...c, value: p.value } : c));
  else next.style = { ...layer.style, color: p.value as Exclude<ColorBy, "topic"> };
  return next;
}
