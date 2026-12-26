import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { trackTypesStrip } from "./typesStrip";
import { useKb } from "@/lib/store";
import { cn } from "@/lib/utils";
import { useFlag } from "@/flags/useFlag";
import { useFavorites } from "./favorites/store";
import { useTheme } from "@/theme/theme";
import { readCanvasColors, withAlpha, type CanvasColors } from "./canvasTheme";
import { useLayers } from "./layers/store";
import { placeNew } from "./placeNew";
import { computeFocus, fadedLinkOpacity, fadedNodeOpacity, focusKey, nodeOpacity, type Focus } from "./focus";
import { ForceGraph, type Anchor, type ForceGraphHandle } from "./ForceGraph";
import { buildGraphData, edgeWeight, edgeWeights, largestComponent, sameSet, type NeighborMap } from "./graphData";
import { createHoverIntent, createSpeedMeter, HOVER_TUNING } from "./hoverIntent";
import { drawArcs } from "./lab/arcs";
import { storyById } from "./lab/views";
import { liveEdgeStory } from "./storyEdges";
import { drawLabelLayer, type FadeState } from "./lab/draw";
import { useLabHud } from "./lab/hud";
import { hopsFrom, type Importance } from "./lab/importance";
import { FORCED } from "./lab/labelPlan";
import { areaNames } from "./lab/regions";
import { drawKbOutlines, kbAnchors, kbGroups, kbLabelSpot, kbNameBottom } from "./lab/kbRegions";
import { bubbleAim, DOT_SLACK_PX, drawBubble, magnetCursor, onDot, pickMagnetic, rgbOf, stepBubble, type Bubble, type ScreenNode } from "./magnet";
import { useCites } from "./shell/citeStore";
import { candidatesOf } from "./shell/replay";
import { ReplayLegend } from "./shell/ReplayLegend";
import { drawSourceCount } from "./shell/countDraw";
import { calmEdge, edgeWidth } from "./edgeWeight";
import { MAX_K } from "./fitFrame";
import { ARRANGE_DATED, arrange as arrangePages, type ArrangeRest, type ArrangeResult } from "./arrange/layouts";
import { adoptPin, pinAt, releasePins, type Pins } from "./arrange/pins";
import { ARRANGE_AIR, ARRANGE_EDGE, ARRANGE_QUIET, drawGuides } from "./arrange/draw";
import { calmMotion, GROW_STEPS, growAt, growCarry, growDuration, growOrder, growShown, useGrow, type GrowOrder } from "./arrange/grow";
import { composePicture, pictureKey } from "./arrange/picture";
import { pageWhens } from "./arrange/when";
import { pluralize } from "./shell/corners/typeGroups";
import type { TypeInfo } from "./schema";
import { sideOffset, sourceCounts } from "./subject";
import { useReplay } from "./shell/replayStore";
import { useSparkOpen } from "./shell/SparkPanelHost";
import { SEARCH_LINE_H, useShellTop } from "./shell/layout";
import { useFullChat } from "./shell/useFullChat";
import { drawPile, formatOfPile, isPile, isPileId, pileRadius } from "./rawLayer";
import { DRAG_PX } from "./selection";
import { useGraphUi } from "./store";
import { useDecor } from "./tools/decor";
import { meaningPositions, topicIndex } from "./embedding/model";
import { useEmbedding } from "./embedding/EmbeddingLayer";
import { clumpAt, rimLayout, type RimLabel, type RimLayout } from "./citationRim";
import { useRimList } from "./rimListStore";
import { CITE_DWELL_MS, CITE_HOLD_MS, drawCite, drawEdges, drawEdgeWords, pickCite } from "./citeHover";
import { wordedEdges } from "./edgeWords";
import { clickEdge as applyEdgeClick, directed, edgeKey, edgeWord, endsOf, lightable as canLight, useEdgeSelect } from "./edgeSelect";
import { useEmbedView } from "./embedding/store";
import { useCorners } from "./shell/corners/cornersStore";
import { drawNode as drawNodeMark } from "./encoding/canvas";
import { shortTitle } from "./encoding/label";
import { LOOK_VARIANT, LOOKS, MARK_SET_VARIANT, MARK_SETS } from "./encoding/markSets";
import { useVariant } from "@/components/variants";
import { markOf } from "./encoding/spec";
import { drawReplayMark, drawReplayPath, LIT_DIM } from "./shell/replayDraw";
import { linkKey, popSources } from "./shell/thinking";
import { drawCiteBadge, drawGlow, drawHotRing, drawWebSource, POP_MS, popScale, THINK_DIM, webSpot } from "./shell/thinkingDraw";
import { ThinkingLegend } from "./shell/ThinkingLegend";
import { useThinking } from "./shell/thinkingStore";
import { outerRadius, personInitials, SOURCE_GLYPH_PX } from "./encoding/spec";
import { colorKey, colorOf, effectiveColorBy, layeredRadii, METRIC_COLORS, NO_AREA, nodeRadius, NONE_GREY, OTHER_AREAS, semanticRadius, useAreaPalette, type ColorBy, type SizeBy } from "./style";
import type { GNode, GraphModel, SimLink, SimNode } from "./types";
import { useChatFull } from "./shell/chatFullStore";
import { drawGhostRing, GHOST_ALPHA, pairKey, PATH_WIDTH, pathGhosts, pathSimLinks, seedGhosts } from "./pathDraw";

export interface CanvasHandle {
  screenOf: (id: string) => { x: number; y: number } | null;
  hovered: () => string | null;
  zoomBy: (factor: number) => void;
  reheat: () => void;
  /** a gentle, local spread of the nodes around a screen point (right-click menu "Spread here") */
  spreadAt: (clientX: number, clientY: number) => void;
  /** glide to these pages and the drawn pages they link to, framed in what the panels leave free */
  frameAround: (ids: readonly string[], ms?: number) => void;
  /** the graph as it is drawn now, on its ground, with the colours' names and a caption (./arrange/picture) */
  picture: (caption: string) => HTMLCanvasElement | null;
}

interface Props {
  model: GraphModel;
  byId: ReadonlyMap<string, GNode>;
  neighbors: NeighborMap;
  visible: ReadonlySet<string>;
  /** The graph is in its Sources view (the drawn types say so, the same reading as the switch) */
  sourcesView?: boolean;
  /** the importance score of the visible pages (lab/importance), shared with the rail */
  imp: Importance;
  /** the kb's page types in the schema's order, with their names: the arrangements (./arrange) name their rows and rings by them */
  types?: readonly TypeInfo[];
  className?: string;
  onOpenMenu: (id: string, x: number, y: number) => void;
  /** right-click on empty space, with where (client coordinates) */
  onBackgroundContext: (x: number, y: number) => void;
  onOpenReader: (id: string) => void;
  /** a plain single click on a page node (no modifier), after it is selected */
  onClickNode?: (id: string) => void;
  /** A pile of the data layer was clicked: open the files of that format. */
  onOpenPile?: (format: string) => void;
}

interface RenderState {
  colors: CanvasColors;
  imp: Importance;
  forced: Map<string, number>;
  hops: Map<string, number> | null;
  focus: Focus | null;
  /** the focus being faded out, with the fade's progress 0..1 (calm hover) */
  prevFocus: Focus | null;
  fadeT: number;
  /** zoom relative to "fit", from the last label frame: the semantic node size reads it */
  zr: number;
  selected: ReadonlySet<string>;
  /** the committed hover: drives the focus and hover labels (the pointer itself is `intent.pointed()`) */
  hover: string | null;
  /** pointer in CSS px of the canvas (the hover lens) */
  pointer: { x: number; y: number } | null;
}

/** How strongly the Sources view pulls each side to its place, and how big a concept must be on screen to show its count. */
const SIDE_PULL = 0.3;
const SIDE_SETTLE_MS = 1400;
/** px kept free under the meaning map: a label under the lowest page plus the Concepts/Sources switch */
const MAP_FIT_BOTTOM = 150;
/** the meaning map draws links at this share of their usual opacity */
const MAP_EDGE = 0.12;
/** Citations by meaning: a cites link's opacity at rest (thin and light, but the web still reads; overlaps darken) */
const RIM_EDGE = 0.5;
/** Citations by meaning: a softer push between papers, so the web settles inside its circle instead of pressing on it */
const RIM_CHARGE = -30;


/** A soft glow under the outer band of an open clump's dots: the clump reads as lifted, with no outline drawn. */
function drawClumpGlow(
  ctx: CanvasRenderingContext2D,
  d: { x: number; y: number; r: number },
  ids: readonly string[],
  pins: ReadonlyMap<string, [number, number]>,
  colors: CanvasColors,
) {
  const at = ids.map((id) => pins.get(id)).filter((p): p is [number, number] => !!p);
  if (!at.length) return;
  const dist = at.map(([x, y]) => Math.hypot(x - d.x, y - d.y));
  const far = Math.max(...dist);
  const band = Math.max(far * 0.72, far - 14);
  const glow = 11;
  ctx.save();
  at.forEach(([x, y], i) => {
    if (dist[i]! < band) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, glow);
    g.addColorStop(0, withAlpha(colors.ring, 0.32));
    g.addColorStop(1, withAlpha(colors.ring, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, glow, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

/** While a clump's list is open, everything else fades to 40 % so the clump and its list read together. */
function rimOpenFade(id: string): number {
  const open = useRimList.getState().open;
  return open && !open.set.has(id) ? 0.4 : 1;
}

/** The topic names of Citations by meaning, on each clump's outer side, at a constant screen size. */
function drawRimLabels(ctx: CanvasRenderingContext2D, labels: readonly RimLabel[], scale: number, colors: CanvasColors) {
  ctx.save();
  const px = 12 / scale;
  for (const l of labels) {
    ctx.textAlign = l.align;
    ctx.textBaseline = l.baseline < 0 ? "bottom" : l.baseline > 0 ? "top" : "middle";
    ctx.font = `600 ${px}px ${colors.font}`;
    ctx.fillStyle = colors.text;
    const name = l.name;
    ctx.fillText(name, l.x, l.y);
    const w = ctx.measureText(name + "  ").width;
    ctx.font = `400 ${px}px ${colors.font}`;
    ctx.fillStyle = colors.muted;
    const cx = l.align === "left" ? l.x + w : l.align === "right" ? l.x - w : l.x;
    if (l.align === "center") ctx.fillText(String(l.count), l.x, l.y + (l.baseline > 0 ? px * 1.2 : -px * 1.2));
    else ctx.fillText(String(l.count), cx, l.y);
  }
  ctx.restore();
}
/** px kept free on the right of the meaning map for the open colour legend */
const MAP_FIT_RIGHT = 290;
const COUNT_MIN_PX = 9;

const EMPTY_IMPORTANCE: Importance = { score: new Map(), terms: new Map(), qrank: new Map(), maxScore: 1 };

/** The 0..1 signal behind a size or colour mode that reads the importance score. */
function metricOf(imp: Importance, n: GNode, by: SizeBy | ColorBy): number {
  const t = imp.terms.get(n.id);
  if (!t) return 0;
  if (by === "evidence") return t.evidence;
  if (by === "gap") return t.gap;
  return (imp.score.get(n.id) ?? 0) / (imp.maxScore || 1);
}

/**
 * The ring: every topic of the vault at a fixed angle (by id), at a radius sized once from the first drawn set.
 * Computed from the whole vault, not the drawn set, so a filter never re-spaces the map (ui-principles §29).
 */
export function themeRing(topicIds: readonly string[], drawnCount: number, linkDistance: number): Map<string, readonly [number, number]> {
  const ids = [...topicIds].sort((a, b) => a.localeCompare(b));
  const radius = (10 * Math.sqrt(drawnCount) + 60) * (linkDistance / 28);
  return new Map(
    ids.map((id, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, ids.length);
      return [id, [radius * Math.cos(a), radius * Math.sin(a)] as const];
    }),
  );
}

/** Topics pinned on the ring; their pages are pulled toward it (the anchored, map-like layout). */
function themeAnchors(nodes: readonly SimNode[], ring: ReadonlyMap<string, readonly [number, number]>): Map<string, readonly [number, number]> {
  const out = new Map<string, readonly [number, number]>();
  for (const t of [...nodes].filter((n) => n.type === "topic").sort((a, b) => a.id.localeCompare(b.id))) {
    const p = ring.get(t.id);
    if (!p) continue;
    t.fx = p[0];
    t.fy = p[1];
    if (t.areas[0] && !out.has(t.areas[0])) out.set(t.areas[0], p);
  }
  return out;
}

/** Missing links (flag ui.embedding-views): each candidate pair as a straight dashed line in the accent colour. */
function drawCandidates(ctx: CanvasRenderingContext2D, nodes: readonly SimNode[], pairs: readonly { a: { slug: string }; b: { slug: string } }[], scale: number, color: string): void {
  const at = new Map<string, SimNode>();
  for (const n of nodes) if (n.x != null && n.y != null) at.set(n.id, n);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.75;
  ctx.lineWidth = 1.4 / scale;
  ctx.setLineDash([5 / scale, 4 / scale]);
  ctx.beginPath();
  for (const p of pairs) {
    const s = at.get(p.a.slug);
    const t = at.get(p.b.slug);
    if (!s || !t) continue;
    ctx.moveTo(s.x as number, s.y as number);
    ctx.lineTo(t.x as number, t.y as number);
  }
  ctx.stroke();
  ctx.restore();
}

const endId = (e: string | SimNode) => (typeof e === "string" ? e : e.id);

/** flag graph.artifacts: air between an unfolded row of view cards and the topmost page framed under it (its mark and name) */
const ROW_FIT_AIR = 26;
/** how far down the unfolded view cards reach, 0 when none is out */
const rowReachOf = (c: { pile: string | null; pileReach: number }): number => (c.pile ? c.pileReach : 0);
const DOUBLE_MS = 380;
/** room under the search line when a selection is framed: its chips, and a name standing above the top page */
const FRAME_TOP_AIR = 84;
/** from this many drawn pages the first layout takes long enough to say "laying out" */
const LAYOUT_SIGN_MIN = 150;
/** how long the pages glide to their places when an arrangement (./arrange) is chosen */
const ARRANGE_MS = 700;
/** px of air beside the docked chat panel: a page's title is centred on its dot and would run under the panel */
const PANEL_LABEL_AIR = 40;
/** The whole-graph fit beside the docked chat: air round the pages, and room under them for the lowest labels */
const DOCKED_FIT_PAD = 28;
const DOCKED_FIT_BOTTOM = 96;
/** The whole-graph fit beside the open colour legend: air round the pages, and room for the page types under them */
const LEGEND_FIT_PAD = 40;
const LEGEND_FIT_BOTTOM = 64;

/**
 * The graph itself: force-graph plus the mouse scheme. Modeless: hover always labels a node and a click
 * labels its neighbours; the wheel pans, pinch or Cmd+wheel zooms; double-click opens the side reader;
 * right-click a node opens its menu. Box, lasso and path selection are tools (./tools), not here.
 */
const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** Air between the search line and the cited pages a cite fit frames (a page mark and its label above it). */
const CITE_FIT_AIR = 56;
/** Room a shortest path keeps below it (its last page's title, the type strip) and around it. */
const PATH_FIT_BOTTOM = 110;
const PATH_AIR = 48;

export const GraphCanvas = forwardRef<CanvasHandle, Props>(function GraphCanvas(
  { model, byId, neighbors, visible: baseVisible, sourcesView = false, imp, types, className, onOpenMenu, onBackgroundContext, onOpenReader, onOpenPile, onClickNode },
  ref,
) {
  const ui = useGraphUi();
  const selection = useKb((s) => s.selection);
  const theme = useTheme((s) => s.theme);
  const fg = useRef<ForceGraphHandle>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);

  const rs = useRef<RenderState>({
    colors: readCanvasColors(),
    imp: EMPTY_IMPORTANCE,
    forced: new Map(),
    hops: null,
    focus: null,
    prevFocus: null,
    fadeT: 1,
    zr: 1,
    selected: new Set(),
    hover: null,
    pointer: null,
  });
  const k = useRef(1);
  const fades = useRef(new Map<string, FadeState>());
  const frame = useRef({ last: 0, churn: 0, hudAt: 0, raf: 0 });
  const pendingFit = useRef(true);
  // flag graph.artifacts: the camera as it was before a row of view cards unfolded (null: no row out, or the reader moved it)
  const rowCamera = useRef<{ x: number; y: number; k: number; sig: number } | null>(null);
  /** counts the changes of what is drawn: a camera saved under another set of pages is not put back */
  const rowSig = useRef(0);
  const rowWas = useRef(false);
  // the page-type strip's box, measured on change (./typesStrip), never per frame
  const stripRef = useRef<ReturnType<typeof trackTypesStrip> | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const t = trackTypesStrip(el);
    stripRef.current = t;
    return () => {
      t.dispose();
      stripRef.current = null;
    };
  }, []);
  const lastClick = useRef<{ id: string | null; at: number }>({ id: null, at: 0 });
  const pressed = useRef(false);
  // the calm graph: hover always settles first and edges rest fainter
  // pages the answer in the left chat panel cites (./shell/citeStore): lit while it is on screen, never selected
  const citeSlugs = useCites((s) => s.slugs);
  const citeFitTick = useCites((s) => s.fitTick);
  const sparkOpen = useSparkOpen();
  // the floating search line lies over the canvas's top: a cite fit keeps the pages below it
  const shellTop = useShellTop();
  const shellTopRef = useRef(shellTop);
  shellTopRef.current = shellTop;
  // the full chat gives the canvas its own box (the right pane): frame inside it, with room for the labels
  const { full: fullChat } = useFullChat();
  // the docked chat panel lies over the canvas's left strip: every fit frames the pages right of it
  const chatDocked = useRef(false);
  chatDocked.current = sparkOpen && !fullChat;
  const chatLeft = () => (chatDocked.current ? Math.min(useChatFull.getState().panelW + PANEL_LABEL_AIR, (wrap.current?.clientWidth ?? Infinity) * 0.4) : 0);
  // the Details card docked on the left edge covers the canvas up to its right side
  const detailsLeft = () => {
    const card = document.querySelector('[data-dock="details"]')?.getBoundingClientRect();
    const area = wrap.current?.getBoundingClientRect();
    return card && area && card.width ? Math.min(Math.max(0, card.right - area.left) + 12, area.width * 0.4) : 0;
  };
  // the open colour legend covers the canvas's right edge by its own width (a long title widens it)
  const legendRight = () => {
    if (!useCorners.getState().order.includes("legend")) return 0;
    const card = document.querySelector('[data-corners="legend"]')?.getBoundingClientRect();
    const area = wrap.current?.getBoundingClientRect();
    return card && area && card.width ? Math.max(0, area.right - card.left) : MAP_FIT_RIGHT;
  };
  const sparkChat = useFlag("spark-chat");
  // flag show-thinking: the answer on screen's pages come back in colour on a grey graph (./shell/thinkingStore);
  // a source it found or opened that the calm graph hides pops in, with only its links to the answer's pages
  const thinkingOn = useFlag("show-thinking") && sparkChat;
  const thinkView = useThinking((s) => (thinkingOn ? s.view : null));
  const thinkHot = useThinking((s) => s.hot);
  useEffect(() => {
    if (!thinkingOn) return;
    useThinking.setState({ byId });
  }, [thinkingOn, byId]);
  const popped = useMemo(
    () => (thinkView ? popSources(thinkView.roles, (id) => byId.get(id)?.layer, baseVisible, neighbors) : { pop: [] as string[], links: new Set<string>() }),
    [thinkView, byId, baseVisible, neighbors],
  );
  const popSet = useMemo(() => new Set(popped.pop), [popped]);
  // a shortest path, previewed or applied, is drawn bold (./pathDraw); while it is previewed, a page on it the view
  // hides (a source in the Concepts view) comes in as a faded ghost, so the path reads whole
  const previewing = useLayers((st) => st.preview !== null);
  const previewPath = useLayers((st) => st.preview?.pathLinks ?? null);
  const appliedPath = useLayers((st) => st.pathLinks);
  // a preview with a path shows its own; any other preview leaves the applied path drawn
  const path = previewing && previewPath ? previewPath : appliedPath;
  const ghosts = useMemo(() => (previewPath ? pathGhosts(previewPath, baseVisible) : []), [previewPath, baseVisible]);
  const ghostSet = useMemo<ReadonlySet<string>>(() => new Set(ghosts), [ghosts]);
  const visible = useMemo<ReadonlySet<string>>(
    () => (popped.pop.length || ghosts.length ? new Set([...baseVisible, ...popped.pop, ...ghosts]) : baseVisible),
    [baseVisible, popped, ghosts],
  );
  // when each popped source first appeared: it scales in once from there
  const popAt = useRef(new Map<string, number>());
  useEffect(() => {
    const now = performance.now();
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const id of popped.pop) if (!popAt.current.has(id)) popAt.current.set(id, still ? -Infinity : now);
    for (const id of [...popAt.current.keys()]) if (!popSet.has(id)) popAt.current.delete(id);
    if (still || !popped.pop.length) return;
    let raf = 0;
    const tick = () => {
      fg.current?.refresh();
      if (performance.now() - now < 400) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [popped, popSet]);
  const think = useMemo(() => (thinkView ? { view: thinkView, pop: popSet, links: popped.links } : null), [thinkView, popSet, popped]);
  // a replay of how an answer was built (./shell/replayStore) lights its trail through the same focus: the camera stays
  const replayView = useReplay((s) => (sparkChat && !thinkingOn ? s.view : null));
  const replayCandidates = useReplay((s) => s.candidates);
  const replayMissed = useReplay((s) => s.missed);
  const replayBad = useReplay((s) => s.bad);
  const candidates = useMemo(
    () => (replayView?.atEnd ? candidatesOf([...replayView.roles].filter(([, r]) => r === "read").map(([id]) => id), neighbors, new Set(replayView.roles.keys()), visible) : []),
    [replayView, neighbors, visible],
  );
  useEffect(() => {
    useReplay.getState().setCandidates(candidates);
  }, [candidates]);
  const replay = useMemo(
    () => (replayView ? { view: replayView, candidates: new Set(replayView.atEnd ? replayCandidates : []), missed: new Set(replayMissed), bad: new Set(replayBad) } : null),
    [replayView, replayCandidates, replayMissed, replayBad],
  );
  const cited = useMemo<ReadonlySet<string>>(() => {
    if (!sparkChat) return new Set();
    if (think) return new Set([...think.view.roles.keys()].filter((id) => visible.has(id)));
    if (replay) return new Set([...replay.view.roles.keys(), ...replay.candidates, ...replay.missed, ...replay.bad].filter((id) => visible.has(id)));
    return new Set(citeSlugs.filter((id) => visible.has(id)));
  }, [sparkChat, citeSlugs, visible, replay, think]);
  const fitSeen = useRef(citeFitTick); // the tick a remounted canvas starts at is not a request
  // a `>` sentence waiting for its second Enter: the pages it would keep light up, the rest dims
  const previewIds = useLayers((st) => st.preview?.ids ?? null);
  const live = useRef({ ui, theme, selection, byId, neighbors, visible, cited, previewIds, replay, think, ghosts: ghostSet, onOpenReader, onOpenMenu, onBackgroundContext, onOpenPile, onClickNode });
  live.current = { ui, theme, selection, byId, neighbors, visible, cited, previewIds, replay, think, ghosts: ghostSet, onOpenReader, onOpenMenu, onBackgroundContext, onOpenPile, onClickNode };

  rs.current.imp = imp;
  const names = useMemo(() => areaNames(model.nodes, model.kbs), [model]);
  const initials = useMemo(() => personInitials(model.nodes), [model]);
  const weights = useMemo(() => edgeWeights(model), [model]);
  const weightsRef = useRef(weights);
  weightsRef.current = weights;
  // the drawn set, swapped only when its members change: `visible` is a new Set on every selection change (the
  // quick filters read the selection), and the force data built from it restarts the layout (a click used to move
  // the graph). Everything keyed on the drawn set uses `shown`.
  const drawn = useRef(visible);
  if (!sameSet(drawn.current, visible)) drawn.current = visible;
  const shown = drawn.current;
  const core = useMemo(() => largestComponent(shown, neighbors), [shown, neighbors]);
  const coreRef = useRef(core);
  coreRef.current = core;
  const radiusOpts = useMemo(
    () => ({
      by: ui.sizeBy,
      base: ui.nodeSize,
      range: ui.lab.nodeRange,
      perceptual: ui.lab.perceptual,
      metric: (n: GNode) => metricOf(rs.current.imp, n, ui.sizeBy),
    }),
    [ui.sizeBy, ui.nodeSize, ui.lab.nodeRange, ui.lab.perceptual, imp], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const radiusRef = useRef(radiusOpts);
  radiusRef.current = radiusOpts;
  // each layer sized on its own scale (./style layeredRadii), over the pages drawn
  // a popped source (flag show-thinking) never resizes the pages already drawn: sizes are scaled over the calm set
  const layered = useMemo(() => layeredRadii(model.nodes.filter((n) => shown.has(n.id) && !popSet.has(n.id) && !ghostSet.has(n.id)), radiusOpts), [model, shown, radiusOpts, popSet, ghostSet]);
  const layeredRef = useRef(layered);
  layeredRef.current = layered;
  // uncited papers in a Citations-by-meaning clump are drawn smaller and quieter: context, not the subject
  const quietRef = useRef<ReadonlySet<string>>(new Set());
  /** Citations by meaning is drawn: its dots a little smaller than elsewhere */
  const rimOnRef = useRef(false);
  const radius = useCallback(
    (n: GNode) => (isPile(n) ? pileRadius(n) : (layeredRef.current?.get(n.id) ?? nodeRadius(n, radiusRef.current)) * (quietRef.current.has(n.id) ? 0.75 : 1) * (rimOnRef.current ? 0.82 : 1)),
    [],
  );
  /**
   * The radius a dot is drawn at, zoom `scale`: semantic zoom (./style) shrinks it as you zoom in, so everything that
   * meets a dot (its click area, the magnet, arrow tips, the rings of a lit edge) uses this, never `radius` alone.
   */
  const drawnRadius = useCallback(
    (n: GNode, scale: number = fg.current?.zoom() ?? 1, k = 1) =>
      semanticRadius(radius(n) * (live.current.ui.spotlight?.has(n.type) ? 1.3 : 1) * k, scale, rs.current.zr),
    [radius],
  );

  // ---- calm hover: the rest of the graph cross-fades between foci instead of switching in one frame
  const fade = useRef({ key: "", at: 0, ms: 0, raf: 0 });
  const startFade = useCallback((prev: Focus | null, next: Focus | null, calm: boolean) => {
    const f = fade.current;
    const key = focusKey(next);
    if (key === f.key) return;
    f.key = key;
    const still = !calm || matchMedia("(prefers-reduced-motion: reduce)").matches;
    f.ms = still ? 0 : next ? HOVER_TUNING.fadeIn : HOVER_TUNING.fadeOut;
    // a fade interrupted midway starts from the current focus: the brief jump is far smaller than a flash
    rs.current.prevFocus = f.ms ? prev : null;
    rs.current.fadeT = f.ms ? 0 : 1;
    f.at = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - f.at) / (f.ms || 1));
      rs.current.fadeT = t;
      if (t >= 1) {
        rs.current.prevFocus = null;
        f.raf = 0;
      } else f.raf = requestAnimationFrame(step);
      fg.current?.refresh();
    };
    if (f.ms && !f.raf) f.raf = requestAnimationFrame(step);
  }, []);

  const recompute = useCallback(() => {
    const { ui: u, selection: sel, byId: ids, neighbors: nb, visible: vis, cited: cite, previewIds: pre } = live.current;
    const gone = intent.current?.pointed();
    if (gone && !vis.has(gone)) {   // filtered out or reloaded: nothing may act on it any more
      intent.current?.reset();
      wrap.current?.classList.remove("graph-pointer");
    }
    if (rs.current.hover && !vis.has(rs.current.hover)) rs.current.hover = null;
    const hover = rs.current.hover;
    if (useLabHud.getState().hover !== hover) useLabHud.setState({ hover });
    const cfg = u.lab;
    const score = rs.current.imp.score;
    rs.current.selected = sel;
    // focus by degree of interest: the selection's hops stay lit, the rest fades
    const hops = cfg.doiHops > 0 && sel.size ? hopsFrom(sel, vis, nb, cfg.doiHops) : null;
    rs.current.hops = hops;
    // a legend spotlight (a type chip under the pointer) is a focus on every drawn page of the type: same fade
    const spot = u.spotlight;
    const byIds = u.spotIds;
    const spotAll = byIds ? new Set([...vis].filter((id) => byIds.has(id))) : spot ? new Set([...vis].filter((id) => spot.has(ids.get(id)?.type ?? ""))) : null;
    // nothing drawn to light (a value just hidden under the pointer) is no spotlight, never a blank, all-dimmed graph
    const spotIds = spotAll?.size ? spotAll : null;
    const base = hops ? { core: new Set(sel), lit: new Set(hops.keys()) } : computeFocus(sel, hover, nb, u.highlight);
    // a preview whose pages are all off screen (a type the view hides) dims nothing: the row says so; one that keeps no
    // page at all still dims everything, which is its answer
    const preLit = pre ? new Set([...pre].filter((id) => vis.has(id))) : null;
    const preIds = pre && preLit && pre.size > 0 && preLit.size === 0 ? null : preLit;
    const next: Focus | null = preIds
      ? { core: preIds, lit: preIds, dim: 0.15 }
      : spotIds
      ? { core: spotIds, lit: spotIds, dim: 0.15 }
      : cite.size
        ? {
            // the cited pages stay lit and the rest stays dim across a click or hover: the user's own focus joins them
            core: new Set([...cite, ...(base?.core ?? []), ...(hover ? [hover] : [])]),
            lit: new Set([...cite, ...(base?.lit ?? []), ...(hover ? [hover] : [])]),
            dim: base?.dim ?? (live.current.think ? THINK_DIM : LIT_DIM)[live.current.theme],
          }
        : base;
    startFade(rs.current.focus, next, true);
    rs.current.focus = next;
    // forced labels: hovered page, the selection, their best neighbours (capped), every page of an "Aa" type
    const forced = new Map<string, number>();
    const put = (id: string, r: number) => {
      const cur = forced.get(id);
      if (vis.has(id) && (cur === undefined || cur > r)) forced.set(id, r);
    };
    // hover neighbours rank by score; a click's by edge weight (then score), so the same page always lights the same ones
    const byScore = (a: string, b: string) => (score.get(b) ?? 0) - (score.get(a) ?? 0) || a.localeCompare(b);
    const byWeight = (id: string) => (a: string, b: string) => edgeWeight(weightsRef.current, id, b) - edgeWeight(weightsRef.current, id, a) || byScore(a, b);
    const topNeighbours = (id: string, cmp = byScore) => [...new Set(nb.get(id) ?? [])].filter((j) => vis.has(j)).sort(cmp).slice(0, cfg.neighborCap);
    if (hover) {
      put(hover, FORCED.hover);
      if (cfg.hoverNeighbors) topNeighbours(hover).forEach((j) => put(j, FORCED.near));
    }
    for (const id of sel) {
      put(id, FORCED.selected);
      topNeighbours(id, cfg.neighborBy === "weight" ? byWeight(id) : byScore).forEach((j) => put(j, FORCED.near));
    }
    for (const id of cite) put(id, FORCED.type);
    if (u.typeLabels.size) for (const id of vis) if (u.typeLabels.has(ids.get(id)?.type ?? "")) put(id, FORCED.type);
    // a spotlit type small enough to label whole (people, topics) gets every label; a big one keeps the budget
    if (spotIds && spotIds.size <= 40) for (const id of spotIds) put(id, FORCED.type);
    rs.current.forced = forced;
    fg.current?.refresh();
  }, [startFade]);

  // What the pointer is on follows it at once (cursor, clicks, drags, the bubble); the focus commits
  // through the hover intent once the pointer settles (./hoverIntent).
  const speed = useRef(createSpeedMeter());
  const intent = useRef<ReturnType<typeof createHoverIntent> | null>(null);
  intent.current ??= createHoverIntent({
    commit: (id) => {
      rs.current.hover = id;
      recompute();
    },
    committed: () => rs.current.hover,
    speed: () => speed.current.speed(performance.now()),
    enabled: () => true,
  });
  const pointed = useCallback(() => intent.current?.pointed() ?? null, []);
  const setHover = useCallback((id: string | null) => {
    if (intent.current?.pointed() === id) return;
    wrap.current?.classList.toggle("graph-pointer", id !== null);
    intent.current?.request(id);
    fg.current?.refresh(); // the ring follows the pointer at once
  }, []);
  useEffect(
    () => () => {
      intent.current?.cancel();
      cancelAnimationFrame(fade.current.raf);
      fade.current.raf = 0;
    },
    [],
  );

  // ---- data: positions of nodes that stay are carried over
  // a path ghost is pinned between its neighbours on the path while previewed, and let go once the
  // view draws it as its own page
  const pinnedGhosts = useRef<string[]>([]);
  // read when the drawn set changes, never a reason to rebuild it
  const revealedRef = useRef(ui.revealed);
  revealedRef.current = ui.revealed;
  const data = useMemo(() => {
    const prev = new Map(fg.current?.nodes().map((n) => [n.id, { x: n.x, y: n.y, fx: n.fx, fy: n.fy }]) ?? []);
    for (const id of pinnedGhosts.current) {
      const p = prev.get(id);
      if (p && !ghostSet.has(id)) prev.set(id, { x: p.x, y: p.y, fx: undefined, fy: undefined });
    }
    if (!ghostSet.size) {
      pinnedGhosts.current = [];
      const d = buildGraphData(model, shown, prev);
      // pages added by hand come in beside the page they hang from, each on a free spot: the drawn pages are held,
      // so the layout alone would leave them in one heap (./placeNew)
      if (prev.size && revealedRef.current.size) placeNew(d.nodes, d.links, revealedRef.current);
      return d;
    }
    pinnedGhosts.current = [...pinnedGhosts.current.filter((id) => ghostSet.has(id)), ...seedGhosts(prev, ghosts, previewPath ?? [], fg.current?.center())];
    // the view is built without its ghosts (a ghost source must not turn the Concepts view's shared-source links off);
    // each ghost then comes in with the path's links alone
    const d = buildGraphData(model, new Set([...shown].filter((id) => !ghostSet.has(id))), prev);
    const onPath = new Set((previewPath ?? []).map(([a, b]) => pairKey(a, b)));
    for (const id of ghosts) {
      const n = byId.get(id);
      const p = prev.get(id);
      if (n) d.nodes.push({ ...n, ...(p?.x != null ? { x: p.x, y: p.y, fx: p.fx, fy: p.fy } : {}) });
    }
    for (const l of model.links)
      if ((ghostSet.has(l.source) || ghostSet.has(l.target)) && shown.has(l.source) && shown.has(l.target) && onPath.has(pairKey(l.source, l.target))) d.links.push({ ...l });
    return d;
  }, [model, shown, ghosts, ghostSet, previewPath, byId]);
  // the path's links in the drawn data, and the pages they touch (their titles are drawn with the path)
  const pathRef = useRef<{ links: SimLink[]; ends: ReadonlySet<string> }>({ links: [], ends: new Set() });
  pathRef.current = useMemo(() => {
    const links = path?.length ? pathSimLinks(data.links as SimLink[], path) : [];
    return { links, ends: new Set(links.flatMap((l) => endsOf(l))) };
  }, [path, data]);
  useEffect(() => {
    fg.current?.refresh();
  }, [path]);
  // a previewed path the line's own panels cover (or that runs off the canvas) is brought into view once, in one
  // move: a pan when it fits at this zoom, else a frame around it
  // (once per path: the same path previewed again, after Tab and Esc say, leaves the user's own pan alone)
  const framedPath = useRef("");
  useEffect(() => {
    const key = previewPath?.map((l) => l.join(">")).join("|") ?? "";
    if (!key || framedPath.current === key) return;
    const timer = window.setTimeout(() => {
      const g = fg.current;
      const el = wrap.current;
      if (!g || !el?.clientHeight || !previewPath) return;
      framedPath.current = key;
      const ids = new Set(previewPath.flat());
      const box = el.getBoundingClientRect();
      const pts = g.nodes().filter((n) => ids.has(n.id)).map((n) => g.screenOf(n)).filter((p): p is { x: number; y: number } => !!p).map((p) => ({ x: p.x - box.left, y: p.y - box.top }));
      if (!pts.length) return;
      const shell = document.querySelector("[data-testid=graph-shell]")?.getBoundingClientRect();
      const top = Math.max(shell ? shell.bottom - box.top : 0, shellTopRef.current + SEARCH_LINE_H) + PATH_AIR;
      const bottom = el.clientHeight - PATH_FIT_BOTTOM;
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      if (y0 >= top && y1 <= bottom && x0 >= PATH_AIR && x1 <= el.clientWidth - PATH_AIR) return;
      const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450;
      if (y1 - y0 > bottom - top || x1 - x0 > el.clientWidth - 2 * PATH_AIR) {
        g.fitIn((n) => ids.has(n.id), 0, ms, PATH_AIR, top, PATH_FIT_BOTTOM);
        return;
      }
      const k = g.zoom();
      const c = g.center();
      const dx = x0 < PATH_AIR || x1 > el.clientWidth - PATH_AIR ? el.clientWidth / 2 - (x0 + x1) / 2 : 0;
      const dy = (top + bottom) / 2 - (y0 + y1) / 2;
      g.centerOn(c.x - dx / k, c.y - dy / k, k, ms);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [previewPath, data]);

  // the anchored layout pins topics on a ring and pulls every page toward its theme; free unpins them
  // the ring is sized once per vault and link distance (from the first drawn set), then stays where it is
  const ringRef = useRef<{ model: GraphModel; linkDistance: number; ring: Map<string, readonly [number, number]> } | null>(null);
  // the Sources view (a source page is drawn): sources sit on the left, concepts on the right
  // a view may set its own layout forces (Citations packs its small components close); the prefs apply otherwise
  const viewForces = storyById(liveEdgeStory(ui.edgeStory, ui.shownTypes, storyById))?.forces;
  // (several knowledge bases keep their own regions: no sides there, and no neutral concepts either)
  // (both sides drawn: a view of sources alone, such as Citations, lays out freely instead of as one squeezed column)
  const sides = useMemo(
    () => sourcesView && (model.kbs?.length ?? 0) <= 1 && data.nodes.some((n) => n.layer === "source") && data.nodes.some((n) => n.layer === "concept"),
    [sourcesView, model, data],
  );
  // ... and in the Concepts view each concept carries a quiet count of its sources, over the whole kb
  const srcCount = useMemo(() => sourceCounts(model.nodes, neighbors), [model, neighbors]);
  const viewRef = useRef({ sides, srcCount });
  viewRef.current = { sides, srcCount };
  // flag ui.embedding-views, the meaning map: every page pinned at its two components (pages without a vector in a
  // column beside them); computed before the ring so that leaving the map hands the topics back to it
  const mapOn = useEmbedView((s) => s.view === "map" && !!s.pc);
  const axes = useEmbedView((s) => s.axes);
  const pcs = useEmbedView((s) => s.pc);
  const mapPins = useRef(new Set<string>());
  const meaning = useMemo(() => {
    const nodes = data.nodes as SimNode[];
    if (!mapOn || !pcs) {
      if (mapPins.current.size) for (const n of nodes) if (mapPins.current.has(n.id)) n.fx = n.fy = undefined;
      mapPins.current.clear();
      return false;
    }
    const half = (10 * Math.sqrt(nodes.length) + 60) * (ui.linkDistance / 28);
    const pos = meaningPositions(nodes.filter((n) => !isPile(n)).map((n) => n.id), pcs, axes, half);
    for (const n of nodes) {
      const p = pos.get(n.id);
      if (!p) continue;
      n.fx = p[0];
      n.fy = p[1];
      mapPins.current.add(n.id);
    }
    return true;
  }, [data, mapOn, pcs, axes, ui.linkDistance]);
  // flag citations-meaning, the Citations view: papers grouped by their embedding topic, each topic's uncited papers
  // pinned as a clump on the rim and its cited ones pulled toward the middle (./citationRim)
  const rimFlag = useFlag("citations-meaning");
  const liveStory = liveEdgeStory(ui.edgeStory, ui.shownTypes, storyById);
  const { report: embedding } = useEmbedding();
  const rimPins = useRef(new Set<string>());
  const rimSig = useRef<{ sig: string; rim: (RimLayout & { small: ReadonlySet<string> }) | null }>({ sig: "", rim: null });
  const rim = useMemo<(RimLayout & { small: ReadonlySet<string> }) | null>(() => {
    const nodes = data.nodes as SimNode[];
    for (const n of nodes) if (rimPins.current.has(n.id)) n.fx = n.fy = undefined;
    rimPins.current.clear();
    if (!rimFlag || liveStory !== "citations" || !embedding || meaning) return null;
    const t = topicIndex(embedding);
    const papers = nodes.filter((n) => !isPile(n));
    const order = embedding.clusters.map((c) => c.id);
    // the plain radius (never the clump shrink), so the layout does not depend on what was drawn before
    const rs0 = papers.map((n) => layeredRef.current?.get(n.id) ?? nodeRadius(n, radiusRef.current)).sort((a, b) => a - b);
    const dot = 2 * (rs0[rs0.length >> 1] || 4);
    const out = rimLayout(papers.map((n) => ({ id: n.id, degree: (n.inDegree ?? 0) + (n.outDegree ?? 0) })), (id) => t.of.get(id), t.names, dot, order);
    // small groups of cited papers (a pair, a chain of three) are pulled to the web harder than the web itself, so
    // they sit beside it instead of drifting toward a clump
    const free = papers.filter((n) => !out.pins.has(n.id));
    const parent = new Map(free.map((n) => [n.id, n.id] as [string, string]));
    const find = (x: string): string => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x)!)), parent.get(x)!));
    for (const l of data.links) {
      const a = typeof l.source === "object" ? (l.source as SimNode).id : (l.source as string);
      const b = typeof l.target === "object" ? (l.target as SimNode).id : (l.target as string);
      if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b));
    }
    const size = new Map<string, number>();
    for (const n of free) size.set(find(n.id), (size.get(find(n.id)) ?? 0) + 1);
    const small = new Set(free.filter((n) => (size.get(find(n.id)) ?? 0) <= 4).map((n) => n.id));
    for (const n of nodes) {
      const p = out.pins.get(n.id);
      if (!p) continue;
      n.fx = n.x = p[0];
      n.fy = n.y = p[1];
      rimPins.current.add(n.id);
    }
    // the same clumps as before (a click, a selection): keep the very same layout, so nothing re-runs or shakes
    const sig = `${[...out.pins].map(([id, [x, y]]) => `${id}:${Math.round(x)}:${Math.round(y)}`).join(",")}|${Math.round(out.web)}|${out.labels.map((l) => `${l.name}:${Math.round(l.x)}:${Math.round(l.y)}`).join(",")}|${[...small].join(",")}`;
    if (rimSig.current.sig === sig && rimSig.current.rim) return rimSig.current.rim;
    const rimOut = { ...out, small };
    rimSig.current = { sig, rim: rimOut };
    return rimOut;
  }, [data, rimFlag, liveStory, embedding, meaning, layered]);
  const rimRef = useRef(rim);
  rimRef.current = rim;
  useEffect(() => useRimList.subscribe(() => fg.current?.refresh()), []);
  // the hovered (or clicked, then pinned) citation: Citations by meaning shows it without a tooltip (./citeHover)
  const cite = useRef<{ link: SimLink | null; pinned: boolean; timer: number; pending: SimLink | null | undefined }>({ link: null, pinned: false, timer: 0, pending: undefined });
  const dataRef = useRef(data);
  dataRef.current = data;
  const setCite = useCallback((link: SimLink | null, pinned = false) => {
    const c = cite.current;
    window.clearTimeout(c.timer);
    c.pending = undefined;
    if (c.link === link && c.pinned === pinned) return;
    c.link = link;
    c.pinned = pinned;
    fg.current?.refresh();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && cite.current.link && setCite(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setCite]);
  // every edge lights up as a citation does, in every view; the kept ones (./edgeSelect) stay lit
  const kept = useRef<SimLink[]>([]);
  useEffect(() => {
    // only the kept edges this view draws: a view without that link, or with its kind hidden, shows none of them
    const resolve = (edges: ReadonlyMap<string, unknown>) => {
      kept.current = edges.size ? (data.links as SimLink[]).filter((l) => edges.has(edgeKey(l)) && !ui.hiddenLinkKinds.has(l.kind)) : [];
      useEdgeSelect.getState().setShown(kept.current.length);
      fg.current?.refresh();
    };
    resolve(useEdgeSelect.getState().edges);
    return useEdgeSelect.subscribe((s, prev) => s.edges !== prev.edges && resolve(s.edges));
  }, [data, ui.hiddenLinkKinds]);
  // a sparse graph with edges of two types or more writes every edge's word, not only the lit one's (./edgeWords)
  const worded = useMemo(() => wordedEdges(data.links as SimLink[], ui.hiddenLinkKinds), [data, ui.hiddenLinkKinds]);
  const wordedRef = useRef(worded);
  wordedRef.current = worded;
  // new data: the shown citation's papers are new objects, so it is dropped (a pinned one too)
  useEffect(() => setCite(null), [data, setCite]);
  useEffect(() => () => window.clearTimeout(cite.current.timer), []);
  // what is lit now: the kept edges and the hovered one, with the pages they touch (cached until either changes)
  const litCache = useRef<{ hover: SimLink | null; kept: SimLink[]; links: SimLink[]; ends: ReadonlySet<string> }>({ hover: null, kept: [], links: [], ends: new Set() });
  const lit = useCallback(() => {
    const c = litCache.current;
    const h = cite.current.link;
    const k = kept.current;
    if (c.hover === h && c.kept === k) return c;
    const links = h && !k.includes(h) ? [...k, h] : k;
    litCache.current = { hover: h, kept: k, links, ends: new Set(links.flatMap((l) => endsOf(l))) };
    return litCache.current;
  }, []);
  /** While an edge is lit, every dot but the pages it touches dims to 40 %. */
  const litFade = useCallback((id: string) => {
    const l = lit();
    return !l.links.length || l.ends.has(id) ? 1 : 0.4;
  }, [lit]);
  // the replay (./arrange/grow, wired further down): a page that has not happened yet is not there, and neither is
  // a link to it
  const grow = useRef<{ order: GrowOrder | null; shown: number; elapsed: number; run: number; span: number }>({ order: null, shown: Infinity, elapsed: 0, run: -1, span: 0 });
  const unborn = useCallback((id: string) => {
    const g = grow.current;
    return !!g.order && (g.order.rank.get(id) ?? 0) >= g.shown;
  }, []);
  const inert = useCallback((n: SimNode) => unborn(n.id), [unborn]);
  const unbornLink = useCallback((l: SimLink) => !!grow.current.order && (unborn(endId(l.source)) || unborn(endId(l.target))), [unborn]);
  /** The links that can light up: every drawn edge of a kind that is shown (and, in a replay, that has happened). */
  const lightable = useCallback((l: SimLink) => canLight(l, live.current.ui.hiddenLinkKinds) && !unbornLink(l), [unbornLink]);
  // the magnifier over a hovered clump, placed at the clump's centre in the canvas box
  const [lens, setLens] = useState<{ name: string; ids: readonly string[]; left: number; top: number } | null>(null);
  const rimHover = useCallback((ev: React.MouseEvent) => {
    const rl = rimRef.current?.labels;
    const g = fg.current;
    const box = wrap.current?.getBoundingClientRect();
    if (!g || !box) return setLens(null);
    const p = g.graphAt(ev.clientX, ev.clientY);
    // the edge under the pointer, with hysteresis and a short dwell; a dot under the pointer wins; a pinned one stays
    const ct = cite.current;
    if (p && !ct.pinned) {
      const next = rs.current.hover ? null : pickCite(dataRef.current.links as SimLink[], ct.link, p.x, p.y, g.zoom(), lightable);
      if (next === ct.link) {
        window.clearTimeout(ct.timer);
        ct.pending = undefined;
      } else if (next !== ct.pending) {
        // a change already waiting for the same edge keeps its clock: slow movement along an edge still shows it
        window.clearTimeout(ct.timer);
        ct.pending = next;
        ct.timer = window.setTimeout(() => setCite(next), next ? CITE_DWELL_MS : CITE_HOLD_MS);
      }
    }
    if (!rimRef.current) return setLens(null);
    const hit = p && rl?.length ? clumpAt(rl, p.x, p.y, 70 / Math.max(g.zoom(), 0.05)) : null;
    const c = hit?.disc ? g.screenOf({ x: hit.disc.x, y: hit.disc.y }) : null;
    if (!hit || !c) return setLens(null);
    const left = c.x - box.left;
    const top = c.y - box.top;
    setLens((was) => (was && was.name === hit.name && was.ids === hit.ids && Math.abs(was.left - left) < 1 && Math.abs(was.top - top) < 1 ? was : { name: hit.name, ids: hit.ids, left, top }));
  }, [setCite, lightable]);
  useEffect(() => {
    if (!rim) useRimList.getState().close();
    // the topics arrive after the graph's first layout: lay out again with the rim's pins, pull and bounds, so the
    // cited web settles inside them instead of where the first layout left it
    else {
      fg.current?.reheat();
      // and frame the result, clumps included, once it has settled
      const t = window.setTimeout(() => mounted.current && fitRef.current(400), 1500);
      return () => window.clearTimeout(t);
    }
  }, [rim]);
  quietRef.current = rim ? new Set(rim.pins.keys()) : new Set();
  rimOnRef.current = !!rim;
  // an arrangement (./arrange) is applied to one library's plain graph: the meaning map, the citation rim and several
  // knowledge bases place their pages themselves, and a saved arrangement rests there
  const arrangeRest: ArrangeRest | null = ui.arrange === "web" ? null : meaning ? "map" : rim ? "citations" : (model.kbs?.length ?? 0) > 1 ? "libraries" : null;
  const arrangeOn = ui.arrange !== "web" && !arrangeRest;
  const anchors = useMemo(() => {
    const nodes = data.nodes as SimNode[];
    // an applied arrangement pins every page itself: no ring, and nothing here touches its pins
    if (meaning || arrangeOn) return null;
    if (ui.layoutMode !== "anchored" || sides) {
      for (const n of nodes) if (n.type === "topic") n.fx = n.fy = undefined;
      return null;
    }
    const r = ringRef.current;
    if (!r || r.model !== model || r.linkDistance !== ui.linkDistance) {
      const topics = model.nodes.filter((n) => n.type === "topic").map((n) => n.id);
      ringRef.current = { model, linkDistance: ui.linkDistance, ring: themeRing(topics, nodes.length, ui.linkDistance) };
    }
    return themeAnchors(nodes, ringRef.current!.ring);
  }, [data, model, ui.layoutMode, ui.linkDistance, sides, meaning, arrangeOn]);
  // several knowledge bases: each is pulled toward its own anchor (a row, left to right), so its pages stay one
  // region and a page with no links cannot drift off; dragging a region's name moves its anchor
  const kbIds = useMemo(() => ((model.kbs?.length ?? 0) > 1 ? model.kbs!.map((k) => k.id) : []), [model]);
  const kbAnchor = useRef(new Map<string, [number, number]>());
  useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of model.nodes) if (n.kb) counts.set(n.kb, (counts.get(n.kb) ?? 0) + 1);
    kbAnchor.current = kbAnchors(kbIds, counts, ui.linkDistance);
  }, [kbIds, model, ui.linkDistance]);
  const anchor = useMemo<Anchor | null>(
    () =>
      meaning
        ? null
        : kbIds.length
        ? { strength: 0.12, target: (n) => (n.kb ? (kbAnchor.current.get(n.kb) ?? null) : null) }
        : rim
        ? { strength: (n) => (rim.small.has(n.id) ? 0.16 : 0.04), target: (n) => rim.pull.get(n.id) ?? null, keepOut: rim.discs, keepIn: rim.web }
        : viewForces?.pack
        ? { strength: viewForces.pack, target: () => [0, 0] }
        : sides
        ? {
            // pulled sideways only: the target keeps the page's own height, so each side settles as a loose column
            strength: SIDE_PULL,
            target: (n) => (isPile(n) || n.layer === "collection" ? null : [(n.layer === "source" ? -1 : 1) * sideOffset(ui.linkDistance, data.nodes.length), n.y ?? 0]),
          }
        : anchors
        ? {
            strength: ui.areaPull,
            target: (n) => {
              const a = n.type === "topic" ? undefined : anchors.get(n.areas?.[0] ?? "");
              return a ? [a[0] * 0.75, a[1] * 0.75] : null;
            },
          }
        : null,
    [anchors, ui.areaPull, kbIds, sides, ui.linkDistance, data.nodes.length, viewForces, meaning, rim],
  );
  // the first layout already uses the mode and pull (settled off screen); only the user's later change animates
  // (compared by value, so StrictMode's second mount run doesn't count as a change)
  const layoutWas = useRef<string | null>(null);
  useEffect(() => {
    const map = meaning ? axes.join(",") : "";
    const now = `${ui.layoutMode}|${ui.areaPull}|${sides}|${map}`;
    const was = layoutWas.current;
    if (was !== null && was !== now) fg.current?.reheat();
    layoutWas.current = now;
    // entering, leaving or turning the meaning map is a layout command: frame the new shape once it has moved
    if (was === null || was.slice(was.lastIndexOf("|") + 1) === map) return;
    const t = setTimeout(() => useGraphUi.getState().fit(), SIDE_SETTLE_MS);
    return () => clearTimeout(t);
  }, [ui.layoutMode, ui.areaPull, sides, meaning, axes]);
  // switching between Concepts and Sources is a layout command (the switch, `> sources`, or a view that draws the
  // other subject): once the two sides have moved apart (or back), the camera frames the new shape. Its own effect,
  // so another layout knob changed meanwhile does not cancel it.
  const sidesWas = useRef<boolean | null>(null);
  useEffect(() => {
    const first = sidesWas.current === null;
    const same = sidesWas.current === sides;
    sidesWas.current = sides;
    if (first || same) return;
    const t = setTimeout(() => useGraphUi.getState().fit(), SIDE_SETTLE_MS);
    return () => clearTimeout(t);
  }, [sides]);

  // ---- arrangements (./arrange): for a graph too dense to read as a web, every drawn page is pinned to a computed
  // place (an island per theme, shelves, a timeline, a wheel, an orbit round one page). Choosing one is a layout
  // command, so the pages glide there; the links, marks, colours and every interaction stay as they are.
  const arrangePins = useRef<Pins>(new Map());
  // when each page happened: for the arrangements that run on time, and for the replay (./arrange/grow)
  const growOn = useGrow((g) => g.on);
  const timed = ARRANGE_DATED.has(ui.arrange) || growOn;
  const whens = useMemo(() => (timed ? pageWhens(model.nodes, byId, neighbors) : null), [timed, model, byId, neighbors]);
  // only the arrangements that run on time are given the dates: a replay starting or ending leaves the others as they are
  const arrangeWhens = ARRANGE_DATED.has(ui.arrange) ? whens : null;
  // ---- the replay (./arrange/grow): the drawn pages appear in the order they happened, in whatever arrangement is
  // on screen. A page that has not happened yet is not drawn, named, hovered or clicked, and neither are its links.
  const growPlaying = useGrow((g) => g.playing);
  const growRun = useGrow((g) => g.run);
  const growing = useMemo(
    () => (growOn && whens ? growOrder((data.nodes as SimNode[]).filter((n) => !isPile(n)).map((n) => n.id), whens) : null),
    [growOn, whens, data],
  );
  grow.current.order = growing;
  // a new replay (or the same one again) starts with no page on screen; when only the drawn pages change under it
  // (a filter, a page type switched off) it stays at the same point in time, and a finished one stays finished
  useEffect(() => {
    const g = grow.current;
    if (!growing) {
      g.elapsed = 0;
      g.shown = Infinity;
      g.run = -1;
    } else {
      growing.bornAt.length = 0;
      if (g.run !== growRun) {
        g.run = growRun;
        g.elapsed = 0;
        g.shown = 0;
      } else Object.assign(g, growCarry(growing, { elapsed: g.elapsed, span: g.span, done: useGrow.getState().done }, calmMotion() ? GROW_STEPS : 0));
      g.span = growDuration(growing.dated);
      useGrow.getState().report(growAt(growing, g.shown));
    }
    fg.current?.refresh();
  }, [growing, growRun]);
  useEffect(() => {
    if (!growing || !growPlaying) return;
    // reduced motion: the pages arrive in ten jumps, without the pop
    const calm = calmMotion();
    let raf = 0;
    let last = performance.now();
    let told = 0;
    const tick = (now: number) => {
      const g = grow.current;
      g.elapsed += Math.min(100, now - last);
      last = now;
      const shown = growShown(growing, g.elapsed, calm ? GROW_STEPS : 0);
      const done = shown >= growing.total;
      if (!calm) for (let k = Math.min(g.shown, growing.dated + 1); k < Math.min(shown, growing.dated + 1); k++) growing.bornAt[k] = now;
      g.shown = shown;
      fg.current?.refresh();
      if (done || now - told > 120) {
        told = now;
        useGrow.getState().report({ ...growAt(growing, shown), done });
      }
      if (!done) raf = requestAnimationFrame(tick);
      // the last pages finish their pop. Reporting the end pauses the replay, which cleans this effect up, so these
      // few frames are not the effect's to cancel: they stop by themselves, or when another replay takes over
      else if (!calm) {
        const until = now + POP_MS + 40;
        const settle = (t: number) => {
          if (grow.current.order !== growing) return;
          fg.current?.refresh();
          if (t < until) requestAnimationFrame(settle);
        };
        requestAnimationFrame(settle);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [growing, growPlaying, growRun]);
  // the replay belongs to the graph on screen
  useEffect(() => () => useGrow.getState().stop(), []);
  const arranged = useMemo<ArrangeResult | null>(() => {
    const nodes = (data.nodes as SimNode[]).filter((n) => !isPile(n));
    if (!arrangeOn) {
      // leaving an arrangement hands its pages back to the force layout; a layout that took over in this same render
      // (the theme ring, the meaning map, the citation rim) has written its own pins by now, and keeps them
      releasePins(arrangePins.current, nodes);
      return null;
    }
    const groupOf = (n: SimNode) => colorKey(n, "area");
    const hue = new Map<string, string>();
    const size = new Map<string, number>();
    for (const n of nodes) {
      const g = groupOf(n);
      if (!hue.has(g)) hue.set(g, colorOf(n, "area", undefined, theme));
      size.set(g, (size.get(g) ?? 0) + 1);
    }
    // the legend's order: by size, "Other areas" and "No area" last
    const last = (g: string) => (g === NO_AREA ? 2 : g === OTHER_AREAS ? 1 : 0);
    const groupOrder = [...size.keys()].sort((a, b) => last(a) - last(b) || size.get(b)! - size.get(a)! || a.localeCompare(b));
    const info = new Map((types ?? []).map((t) => [t.id, t] as const));
    const schemaOrder = (types ?? []).map((t) => t.id);
    // shelves and lanes read sources first (what was read, then what came of it); the wheel keeps sources on the rim
    const sourcesFirst = [...schemaOrder.filter((t) => info.get(t)?.layer === "source"), ...schemaOrder.filter((t) => info.get(t)?.layer !== "source")];
    const res = arrangePages(ui.arrange, {
      nodes: nodes.map((n) => ({ id: n.id, type: n.type, r: radius(n), group: groupOf(n), score: imp.score.get(n.id) ?? 0, when: arrangeWhens?.get(n.id) ?? null })),
      groupOrder,
      groupColor: (g) => hue.get(g) ?? NONE_GREY,
      typeOrder: ui.arrange === "wheel" ? schemaOrder : sourcesFirst,
      typeLabel: (t) => pluralize(info.get(t)?.label ?? t.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase())),
      neighbors: (id) => neighbors.get(id) ?? [],
      centre: ui.arrangeCentre,
      title: (id) => {
        const n = byId.get(id);
        return n ? shortTitle(n, "short") : id;
      },
    });
    if (!res) return null;
    // a page never drawn yet starts in its place; a page already on screen is held where it is until the glide below
    for (const n of nodes) {
      const p = res.pos.get(n.id);
      if (!p) continue;
      if (n.x == null || n.y == null) pinAt(arrangePins.current, n, p[0], p[1]);
      else pinAt(arrangePins.current, n, n.x, n.y);
    }
    return res;
    // `imp` and `radius` follow the drawn set (`data`); the theme changes the groups' hues
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, arrangeOn, ui.arrange, ui.arrangeCentre, theme, types, arrangeWhens]);
  const arrangedRef = useRef<ArrangeResult | null>(null);
  arrangedRef.current = arranged;
  // the switch (./arrange/ArrangeControl) says why the chosen arrangement is not on screen
  useEffect(() => {
    if (useGraphUi.getState().arrangeRest !== arrangeRest) useGraphUi.setState({ arrangeRest });
  }, [arrangeRest]);
  useEffect(() => () => useGraphUi.setState({ arrangeRest: null }), []);
  // a large graph is laid out off screen before its first frame (seconds on a big library): say so meanwhile
  const paintedRef = useRef(false);
  const [painted, setPainted] = useState(false);
  /**
   * The camera on an arrangement: its pages' box inside what the panels, the search line, the strip and the guides'
   * names leave free. (The plain frame caps a right panel at a third of the canvas, too little for names on both sides.)
   */
  const frameArranged = useCallback((air: readonly [number, number, number, number], left: number, right: number, top: number, ms: number): boolean => {
    const el = wrap.current;
    const res = arrangedRef.current;
    if (!el || !res?.pos.size || !fg.current) return false;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const [x, y] of res.pos.values()) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const W = el.clientWidth;
    const H = el.clientHeight;
    const pad = 28;
    // a window too small for the names keeps a band for the pages and lets the names run off; a phone keeps most of
    // its width for them (an open legend then lies over the picture, as it does over the web)
    const band = W < 640 ? 0.2 : 0.4;
    const L = Math.min(left + air[0] + pad, W * band);
    const R = Math.max(W - right - air[2] - pad, W * (1 - band));
    const T = Math.min(top + air[1] + pad / 2, H * 0.4);
    const B = Math.max(H - LEGEND_FIT_BOTTOM - air[3], H * 0.6);
    const k = Math.min(MAX_K, (R - L) / Math.max(1, x1 - x0), (B - T) / Math.max(1, y1 - y0));
    fg.current.lookAt((x0 + x1) / 2 - ((L + R) / 2 - W / 2) / k, (y0 + y1) / 2 - ((T + B) / 2 - H / 2) / k, k, ms);
    return true;
  }, []);
  const arrangeWas = useRef<boolean | null>(null);
  useEffect(() => {
    const first = arrangeWas.current === null;
    const was = arrangeWas.current;
    arrangeWas.current = !!arranged;
    if (!arranged) {
      if (!was) return;
      // back to the web: the pages are free again and the layout settles from where they stand
      fg.current?.reheat();
      const t = setTimeout(() => useGraphUi.getState().fit(), SIDE_SETTLE_MS);
      return () => clearTimeout(t);
    }
    const moves = (data.nodes as SimNode[]).flatMap((n) => {
      const p = arranged.pos.get(n.id);
      return p && n.x != null && n.y != null ? [{ n, x0: n.x, y0: n.y, x1: p[0], y1: p[1] }] : [];
    });
    const far = moves.some((m) => Math.abs(m.x1 - m.x0) > 0.5 || Math.abs(m.y1 - m.y0) > 0.5);
    const still = first || !far || (typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    const ms = still ? 0 : ARRANGE_MS;
    const t0 = performance.now();
    let raf = 0;
    let fitTimer = 0;
    const step = () => {
      const t = ms ? Math.min(1, (performance.now() - t0) / ms) : 1;
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      for (const m of moves) pinAt(arrangePins.current, m.n, m.x0 + (m.x1 - m.x0) * e, m.y0 + (m.y1 - m.y0) * e);
      fg.current?.refresh();
      if (t < 1) raf = requestAnimationFrame(step);
      // the new picture has another shape: frame it once the pages are there (the first frame is framed by the load)
      else if (far && !first) fitTimer = window.setTimeout(() => useGraphUi.getState().fit(), 30);
    };
    step();
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(fitTimer);
    };
    // the glide follows the arrangement, which already follows the drawn set
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arranged]);

  useEffect(() => {
    fg.current?.refresh();
  }, [ui.hiddenLinkKinds]);

  // ---- tool decor (experiment halos, faded links) is read at draw time; a change only needs a redraw
  useEffect(() => useDecor.subscribe(() => fg.current?.refresh()), []);
  useEffect(() => useEmbedView.subscribe((a, b) => (a.lens !== b.lens || a.pc !== b.pc || a.view !== b.view) && fg.current?.refresh()), []);
  useEffect(() => {
    fg.current?.refresh();
  }, [thinkHot]);
  // a favorite page wears a quiet ring
  useEffect(() => useFavorites.subscribe(() => fg.current?.refresh()), []);

  // the area hues (variant area-colours): GraphScreen ranks the areas onto them first, then this redraws
  const areaHues = useAreaPalette();
  // the icon set and the look (variants graph-marks, graph-look): the encoding reads them itself, this redraws
  const [markSetNow] = useVariant(MARK_SET_VARIANT, MARK_SETS, "rings");
  const [lookNow] = useVariant(LOOK_VARIANT, LOOKS, "flat");
  useEffect(() => {
    fg.current?.refresh();
  }, [markSetNow, lookNow]);
  // ---- redraw when anything the draw reads changes
  useEffect(() => {
    rs.current.colors = readCanvasColors();
    recompute();
  }, [recompute, theme, areaHues, visible, selection, byId, neighbors, ui.highlight, ui.lab, ui.typeLabels, ui.spotlight, ui.spotIds, ui.colorBy, ui.linkOpacity, radiusOpts, layered, imp, cited, previewIds]);

  // another knowledge base picked in the header menu is a changed set of pages too
  const kbSig = model.kbs?.map((k) => k.id).join(",") ?? "";
  // a changed set of pages is framed after a moment and framed again once the layout settles: at the moment the
  // pages may still be drifting from their old places, and a single early fit left a view (Thesis) in a corner.
  // Panning or zooming in between cancels the settled fit, so it never takes the view away from the user.
  useEffect(() => {
    pendingFit.current = true;
    rowSig.current += 1;
    const t = window.setTimeout(() => {
      if (pendingFit.current) fitRef.current();
    }, 1600);
    return () => window.clearTimeout(t);
  }, [ui.shownTypes, ui.shownDepths, ui.view, kbSig]);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const mine = () => (pendingFit.current = false);
    // a zoom or a drag while a row of view cards is out: the camera is the reader's now, folding the row leaves it
    const moved = (e: Event) => (e.type === "wheel" || (e as PointerEvent).buttons > 0) && (rowCamera.current = null);
    el.addEventListener("wheel", mine, { passive: true });
    el.addEventListener("pointerdown", mine);
    el.addEventListener("wheel", moved, { passive: true });
    el.addEventListener("pointermove", moved);
    return () => {
      el.removeEventListener("wheel", mine);
      el.removeEventListener("pointerdown", mine);
      el.removeEventListener("wheel", moved);
      el.removeEventListener("pointermove", moved);
    };
  }, []);

  // ---- fit (largest connected component: stray islands drift far out and would shrink everything)
  const multiKb = useRef(false);
  multiKb.current = (model.kbs?.length ?? 0) > 1;
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);
  const framed = useRef(false);
  const fit = useCallback((ms = 400) => {
    // a canvas with no size yet (still laying out) would frame everything into its corner: try again shortly,
    // but never after unmount (a canvas that never gets a size, as in jsdom, would retry forever)
    if (!wrap.current?.clientWidth || !wrap.current.clientHeight) {
      window.setTimeout(() => mounted.current && fitRef.current(ms), 200);
      return;
    }
    if (!live.current.visible.size) return;
    // several knowledge bases are separate islands by design: frame them all, not the largest one
    // ... and Citations by meaning frames the web and every clump round it (the clumps are the rest of the picture)
    // ... and an arrangement (./arrange) is one picture: every page of it is framed, with room for its names
    const arr = arrangedRef.current ? ARRANGE_AIR[live.current.ui.arrange] : null;
    const core = multiKb.current || rimRef.current || arr ? new Set<string>() : largestComponent(live.current.visible, live.current.neighbors);
    const pick = core.size > 1 ? (n: SimNode) => core.has(n.id) || isPile(n) : undefined;
    // the meaning map frames every page with room under it, so the lowest labels stay clear of the subject switch
    // (positions not settled yet: the usual fit, so the camera is never left unframed)
    const left = Math.max(chatLeft(), detailsLeft());
    const right = legendRight();
    // flag graph.artifacts: a row of view cards unfolded from the pin's top card lies over the top of the canvas;
    // every frame keeps the pages below it
    const reach = rowReachOf(useCorners.getState());
    const under = (top: number) => (reach ? Math.max(top, reach + ROW_FIT_AIR) : top);
    const laid = !!arr && frameArranged(arr, left, right, under(shellTopRef.current + SEARCH_LINE_H + 8), ms);
    const mapped = !laid && useEmbedView.getState().view === "map" && !!fg.current?.fitIn(pick ?? (() => true), left, ms, 72, under(96), MAP_FIT_BOTTOM, right);
    // a shortest path carries each page's full title over its dot: the top one keeps clear of the
    // search line and the chip row under it
    const routed = !mapped && pathRef.current.links.length > 0 && !!fg.current?.fitIn(pick ?? (() => true), left, ms, 72, under(shellTopRef.current + SEARCH_LINE_H + CITE_FIT_AIR + 40), PATH_FIT_BOTTOM, right);
    // a view a "show" layer picked (a pressed source kind, "show only") has its chip row under the search line:
    // every page of it is framed, the lone ones too, with the top title clear of that row. A search or a style-only
    // stack keeps the usual fit
    const layered = !mapped && !routed && !multiKb.current && !rimRef.current && live.current.ui.view?.kind === "picked" && useLayers.getState().stack.layers.some((l) => l.kind === "show" && l.target === "nodes") && !!fg.current?.fitIn(() => true, left, ms, 72, under(shellTopRef.current + SEARCH_LINE_H + CITE_FIT_AIR + 40), PATH_FIT_BOTTOM, right);
    // beside the docked chat the whole graph is framed right of the panel, clear of the legend
    const docked = !mapped && !routed && !layered && left > 0 && !!fg.current?.fitIn(pick ?? (() => true), left, ms, DOCKED_FIT_PAD, under(shellTopRef.current + SEARCH_LINE_H + 8), DOCKED_FIT_BOTTOM, right);
    // a row out: the whole drawn set framed below it (the plain fit knows nothing of the cards)
    const rowed = !mapped && !routed && !layered && !docked && reach > 0 && !!fg.current?.fitIn(pick ?? (() => true), left, ms, DOCKED_FIT_PAD, reach + ROW_FIT_AIR, DOCKED_FIT_BOTTOM, right);
    // the open colour legend lies over the right edge: the pages are framed in what is left of the canvas, so none
    // sits under it (the plain fit knows nothing of the card)
    const beside = !laid && !mapped && !routed && !layered && !docked && !rowed && right > 0 && !!fg.current?.fitIn(pick ?? (() => true), 0, ms, LEGEND_FIT_PAD, under(shellTopRef.current + SEARCH_LINE_H + 8), LEGEND_FIT_BOTTOM, right);
    if (!laid && !mapped && !routed && !layered && !docked && !rowed && !beside) fg.current?.fit(pick, ms);
    framed.current = true;
    window.setTimeout(() => {
      k.current = fg.current?.zoom() ?? 1;
      recompute();
    }, ms + 50);
  }, [recompute]);

  const fitRef = useRef(fit);
  fitRef.current = fit;
  useEffect(() => {
    if (ui.fitTick > 0) fit();
  }, [ui.fitTick, fit]);

  // flag graph.artifacts: unfolding a row of view cards frames the graph in the area below it, so the cards hide no page;
  // folding it puts the camera back where it was, unless the reader moved it or changed the view meanwhile
  const rowReach = useCorners(rowReachOf);
  useEffect(() => {
    const g = fg.current;
    if (rowReach > 0) {
      if (!g || !framed.current) return;
      // out for the first time: keep the camera to put back; a row that only changed height keeps the first one
      if (!rowWas.current) rowCamera.current = { ...g.center(), k: g.zoom(), sig: rowSig.current };
      else if (!rowCamera.current) return;
      rowWas.current = true;
      pendingFit.current = false;
      fitRef.current(450);
      return;
    }
    const was = rowCamera.current;
    rowCamera.current = null;
    rowWas.current = false;
    if (!g || !was) return;
    if (was.sig === rowSig.current) g.centerOn(was.x, was.y, was.k, 450);
    else fitRef.current(450);
    const t = window.setTimeout(() => {
      k.current = fg.current?.zoom() ?? 1;
      recompute();
    }, 500);
    return () => window.clearTimeout(t);
  }, [rowReach, recompute]);

  // a new answer (or a chat opened) frames the cited pages in the area right of the chat panel; nothing else re-frames
  useEffect(() => {
    if (citeFitTick === fitSeen.current) return;
    fitSeen.current = citeFitTick;
    let tries = 0;
    let timer = 0;
    const attempt = () => {
      const ids = live.current.cited;
      if (!ids.size) return;
      pendingFit.current = false;
      if (fg.current?.fitIn((n) => ids.has(n.id), chatLeft(), 600, fullChat ? 110 : 72, shellTopRef.current + SEARCH_LINE_H + CITE_FIT_AIR)) {
        window.setTimeout(() => {
          k.current = fg.current?.zoom() ?? 1;
          recompute();
        }, 650);
      } else if (tries++ < 40) timer = window.setTimeout(attempt, 100);
    };
    attempt();
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [citeFitTick]);

  // ---- pending focus: wait for the page to be drawn and laid out, then centre on it
  useEffect(() => {
    const req = ui.focusRequest;
    if (!req) return;
    const node = byId.get(req.id);
    if (!node) {
      useGraphUi.setState({ focusRequest: null });
      return;
    }
    if (!shown.has(req.id)) {
      useGraphUi.setState({ revealed: new Set([...live.current.ui.revealed, req.id]) });
      return;
    }
    let tries = 0;
    let timer = 0;
    const attempt = () => {
      const n = fg.current?.nodes().find((m) => m.id === req.id);
      if (n && Number.isFinite(n.x) && Number.isFinite(n.y)) {
        useKb.getState().setSelection([req.id]);
        fg.current?.centerOn(n.x as number, n.y as number, req.zoom && k.current < 1.6 ? 2.2 : undefined, 600);
        useGraphUi.setState({ focusRequest: null });
      } else if (tries++ < 40) {
        timer = window.setTimeout(attempt, 100);
      } else {
        useGraphUi.setState({ focusRequest: null });
      }
    };
    attempt();
    return () => window.clearTimeout(timer);
  }, [ui.focusRequest, byId, shown, data]);

  // ---- the magnetic pointer: nearest page within its own reach
  /** Every drawn page on screen (client px), at the radius it is drawn at. */
  const screenNodes = useCallback((): ScreenNode[] => {
    const g = fg.current;
    if (!g) return [];
    const scale = g.zoom();
    const list: ScreenNode[] = [];
    for (const n of g.nodes()) {
      if (unborn(n.id)) continue;
      const s = g.screenOf(n);
      if (s) list.push({ id: n.id, x: s.x, y: s.y, r: drawnRadius(n, scale) * scale });
    }
    return list;
  }, [drawnRadius]);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let queued = false;
    let last: { x: number; y: number } | null = null;
    // an edge right under the pointer wins over the pull of a nearby page, unless the pointer is on a dot
    const target = (x: number, y: number, list: ScreenNode[] = screenNodes()) => {
      const g = fg.current;
      if (g && !onDot(list, x, y, DOT_SLACK_PX)) {
        const p = g.graphAt(x, y);
        if (p && pickCite(dataRef.current.links as SimLink[], cite.current.link, p.x, p.y, g.zoom(), lightable)) return null;
      }
      return pickMagnetic(list, x, y, pointed());
    };
    const retarget = () => {
      queued = false;
      if (!fg.current || !last || !live.current.ui.magnet || pressed.current) return;
      setHover(target(last.x, last.y));
      kick();
    };

    // the soft bubble joining pointer and target, on a canvas laid over the graph
    el.style.setProperty("--magnet-cursor", magnetCursor());
    let bubble: Bubble = { r: 0, a: 0 };
    let raf = 0;
    let recheckAt = 0;
    const paint = () => {
      raf = 0;
      const cv = overlay.current;
      const ctx = cv?.getContext("2d");
      if (!cv || !ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const aim = !!last && live.current.ui.magnet && !pressed.current;
      // the layout can drift under a pointer that holds still: re-check the target a few times a second
      const now = performance.now();
      const list = aim ? screenNodes() : [];
      if (aim && last && now - recheckAt > 150) {
        recheckAt = now;
        setHover(target(last.x, last.y, list));
      }
      const t = list.find((n) => n.id === pointed()) ?? null;
      const { want, strength } = t && last ? bubbleAim(t, last.x, last.y, list) : { want: 0, strength: 0 };
      bubble = stepBubble(bubble, want, strength, matchMedia("(prefers-reduced-motion: reduce)").matches);
      const p = rs.current.pointer;
      if (p) {
        const box = el.getBoundingClientRect();
        const rgb = rgbOf(getComputedStyle(document.documentElement).getPropertyValue("--primary"));
        drawBubble(ctx, p.x, p.y, t && { ...t, x: t.x - box.left, y: t.y - box.top }, bubble, rgb);
      }
      if (t || bubble.a > 0.02) raf = requestAnimationFrame(paint);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(paint);
    };
    const move = (e: PointerEvent) => {
      last = { x: e.clientX, y: e.clientY };
      speed.current.note(e.clientX, e.clientY, performance.now());
      const r = el.getBoundingClientRect();
      rs.current.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (live.current.ui.lab.lens) fg.current?.refresh();
      if (!live.current.ui.magnet || queued) return;
      queued = true;
      requestAnimationFrame(retarget);
    };
    const leave = () => {
      last = null;
      rs.current.pointer = null;
      if (live.current.ui.magnet) setHover(null);
      kick();
    };
    const down = (e: PointerEvent) => {
      if (e.button === 0) pressed.current = true;
      kick();
    };
    const up = () => {
      if (!pressed.current) return;
      pressed.current = false;
      requestAnimationFrame(retarget);
    };
    // the view moved under the pointer
    const wheel = () => requestAnimationFrame(retarget);
    el.addEventListener("pointermove", move, { passive: true });
    el.addEventListener("pointerleave", leave);
    el.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up);
    el.addEventListener("wheel", wheel, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up);
    };
  }, [screenNodes, setHover, pointed]);

  // ---- right-click: a node opens its menu, empty space closes the panels and drops the selection.
  // A right-drag is the box / lasso selection (tools/RegionOverlay), so the click is decided on release:
  // some systems fire `contextmenu` on press. Without a pressed right button (keyboard, long-press) it acts at once.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let press: { x: number; y: number; id: number; node: string | null; moved: boolean } | null = null;
    const act = (x: number, y: number, node: string | null) => {
      if (node && !isPileId(node)) live.current.onOpenMenu(node, x, y);
      else if (!node) live.current.onBackgroundContext(x, y);
    };
    let released = -Infinity;
    const ctx = (e: MouseEvent) => {
      e.preventDefault();
      // Windows and Linux fire `contextmenu` just after the release that already acted (or ended a drag)
      if (!press && e.timeStamp - released > 150) act(e.clientX, e.clientY, pointed());
    };
    const down = (e: PointerEvent) => {
      if (e.button === 2) press = { x: e.clientX, y: e.clientY, id: e.pointerId, node: pointed(), moved: false };
    };
    const move = (e: PointerEvent) => {
      if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= DRAG_PX) press.moved = true;
    };
    const up = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.id) return;
      const p = press;
      press = null;
      released = e.timeStamp;
      if (e.type === "pointerup" && !p.moved) act(e.clientX, e.clientY, p.node);
    };
    el.addEventListener("contextmenu", ctx);
    el.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      el.removeEventListener("contextmenu", ctx);
      el.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      screenOf: (id) => {
        const n = fg.current?.nodes().find((m) => m.id === id);
        return n ? fg.current?.screenOf(n) ?? null : null;
      },
      hovered: pointed,
      zoomBy: (f) => fg.current?.zoomBy(f),
      reheat: () => fg.current?.reheat(),
      spreadAt: (x, y) => fg.current?.spreadAt(x, y),
      frameAround: (ids, ms = 650) => {
        // the pages and the drawn pages they link to, in what the panels leave free
        const near = new Set(ids);
        for (const id of ids) for (const j of live.current.neighbors.get(id) ?? []) if (live.current.visible.has(j)) near.add(j);
        fg.current?.fitIn((n) => near.has(n.id), Math.max(chatLeft(), detailsLeft()), ms, 96, shellTopRef.current + SEARCH_LINE_H + FRAME_TOP_AIR, 120, legendRight());
      },
      picture: (caption) => {
        // force-graph's own canvas is the first one in here, and holds everything the picture shows (the marks, names
        // and guides); the overlay holds only what follows the pointer, which a picture leaves out
        const base = wrap.current?.querySelector("canvas");
        const g = fg.current;
        if (!base || !g) return null;
        const colors = rs.current.colors;
        // the picture names its colours when they are the themes; any other colouring keeps its on-screen legend only
        const groups = new Map<string, { color: string; count: number }>();
        if (effectiveColorBy(live.current.ui.colorBy) === "area")
          for (const n of g.nodes()) {
            if (isPile(n) || unborn(n.id)) continue;
            const k = colorKey(n, "area");
            const had = groups.get(k);
            if (had) had.count++;
            else groups.set(k, { color: colorOf(n, "area", undefined, live.current.theme), count: 1 });
          }
        // where the on-screen legend stands the graph has left room, so the picture's legend goes there; with the
        // legend folded it gets a strip of its own beside the graph
        const card = useCorners.getState().order.includes("legend") ? document.querySelector('[data-corners="legend"]')?.getBoundingClientRect() : undefined;
        const area = wrap.current?.getBoundingClientRect();
        return composePicture({
          layers: [base],
          width: base.width,
          height: base.height,
          ratio: base.width / Math.max(1, base.clientWidth),
          ground: colors.ground ?? colors.background,
          text: colors.text,
          muted: colors.muted,
          font: colors.font,
          key: pictureKey(groups, [OTHER_AREAS, NO_AREA]),
          keyAt: card && area && card.width ? { left: Math.max(0, card.left - area.left), top: Math.max(0, card.top - area.top) } : null,
          caption,
        });
      },
    }),
    [unborn],
  );
  // read-only probe for the e2e motion tests (tests/e2e): every drawn page's id and screen position
  useEffect(() => {
    const w = window as unknown as { __kbGraph?: unknown };
    w.__kbGraph = {
      selected: () => live.current.selection.size,
      nodes: () =>
        (fg.current?.nodes() ?? []).map((n) => ({ id: n.id, type: n.type, deg: live.current.neighbors.get(n.id)?.length ?? 0, gx: n.x, gy: n.y, ...(fg.current?.screenOf(n) ?? { x: NaN, y: NaN }) })),
    };
    return () => void delete w.__kbGraph;
  }, []);

  // ---- clicks
  const clickNode = useCallback(
    (id: string, ev: MouseEvent) => {
      if (cite.current.pinned) setCite(null);
      // a paper in an uncited clump opens its topic's list, scrolled to it (the clump itself never moves)
      if (quietRef.current.has(id)) {
        const l = rimRef.current?.labels.find((x) => x.ids.includes(id));
        if (l) {
          useRimList.getState().show(l.name, l.ids, id);
          return;
        }
      }
      if (isPileId(id)) {
        live.current.onOpenPile?.(formatOfPile(id));
        return;
      }
      const now = Date.now();
      const last = lastClick.current;
      if (last.id === id && now - last.at < DOUBLE_MS) {
        lastClick.current = { id: null, at: 0 };
        live.current.onOpenReader(id);
        return;
      }
      lastClick.current = { id, at: now };
      const rp = live.current.replay;
      if (rp?.view.atEnd && rp.candidates.has(id)) {
        useReplay.getState().toggleMissed(id); // a page the agent could have read: marked, not selected
        return;
      }
      if (rp) useReplay.getState().pick(rp.view.roles.get(id) === "cited" ? id : null);
      if (!rp && live.current.cited.has(id)) useCites.getState().scrollTo(id);
      const kb = useKb.getState();
      if (ev.shiftKey || ev.metaKey || ev.ctrlKey) kb.toggle(id);
      else {
        kb.setSelection([id]);
        live.current.onClickNode?.(id);
      }
    },
    [],
  );

  const onNodeClick = useCallback((n: SimNode, ev: MouseEvent) => void (unborn(n.id) || clickNode(n.id, ev)), [clickNode, unborn]);
  // a click on an edge keeps it, Cmd- or Shift-click adds or removes it (./edgeSelect). True when
  // the click was the edge's; with the magnet on, the pulled page takes it instead
  const clickEdge = useCallback(
    (l: SimLink, ev: MouseEvent): boolean => {
      if (!lightable(l) || (live.current.ui.magnet && pointed())) return false;
      if (cite.current.pinned) setCite(null);
      applyEdgeClick(l, ev);
      return true;
    },
    [lightable, setCite],
  );
  // with the magnet a near miss can land on an edge or the background: that click belongs to the pulled node
  const onNearMiss = useCallback(
    (ev: MouseEvent) => {
      const id = pointed();
      if (live.current.ui.magnet && id) {
        clickNode(id, ev);
        return;
      }
      // a click on a clump or its name opens the clump's list; any other empty click closes an open one
      const rl = rimRef.current?.labels;
      const g = fg.current;
      if (rl?.length && g) {
        const p = g.graphAt(ev.clientX, ev.clientY);
        const hit = p ? clumpAt(rl, p.x, p.y, 70 / Math.max(g.zoom(), 0.05)) : null;
        if (hit) {
          if (cite.current.link) setCite(null);
          useRimList.getState().show(hit.name, hit.ids);
          return;
        }
        if (useRimList.getState().open) useRimList.getState().close();
      }
      // a click on the lit edge's band that missed the drawn line is still the edge's (not while the lit edge is changing)
      if (cite.current.link && cite.current.pending === undefined && clickEdge(cite.current.link, ev)) return;
      if (cite.current.link) setCite(null);
      if (!ev.shiftKey && !ev.metaKey && !ev.ctrlKey) useKb.getState().clearSelection();
    },
    [clickNode, clickEdge],
  );

  // ---- drawing
  const drawNode = useCallback(
    (n: SimNode, ctx: CanvasRenderingContext2D, scale: number) => {
      const { colors, focus, selected } = rs.current;
      // the ring follows the pointer at once (small, local feedback); dim and labels wait for the intent
      const hover = intent.current?.pointed() ?? null;
      if (n.x == null || n.y == null) return;
      if (isPile(n)) {
        drawPile(n, ctx, scale, colors, hover === n.id);
        return;
      }
      if (unborn(n.id)) return;
      // a spotlit type (legend hover) is drawn a third larger as well as lit; semantic zoom (./style)
      const tk = live.current.think;
      // a page the replay has just brought in arrives with the same pop as a page of an answer
      const born = grow.current.order ? grow.current.order.bornAt[grow.current.order.rank.get(n.id) ?? 0] : undefined;
      const r = drawnRadius(n, scale, tk?.pop.has(n.id) ? popScale(popAt.current.get(n.id), performance.now()) : born !== undefined ? Math.max(0.05, popScale(born, performance.now())) : 1);
      const ghost = live.current.ghosts.has(n.id);
      const alpha = fadedNodeOpacity(n.id, focus, rs.current.prevFocus, rs.current.fadeT) * (rimRef.current?.pins.has(n.id) ? 0.7 : 1) * (rimOpenFade(n.id)) * litFade(n.id) * (ghost ? GHOST_ALPHA : 1);
      const isSel = selected.has(n.id);
      const halo = useDecor.getState().halo?.get(n.id);
      if (halo) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + (2 + 4 * halo) / scale, 0, 2 * Math.PI);
        ctx.fillStyle = withAlpha(colors.warn, 0.15 + 0.55 * halo);
        ctx.fill();
      }
      const by = effectiveColorBy(live.current.ui.colorBy);
      // an ordered colouring is a neutral ramp (lightness), so it never fights the area hulls
      const role = tk?.view.roles.get(n.id);
      // flag show-thinking: a page that is not part of the answer is grey as well as dim
      // the Sources view colours the sources; the concepts beside them stay neutral, so the colour has one meaning
      const aside = viewRef.current.sides && n.layer !== "source";
      // flag ui.embedding-views, missing links: the pages of a candidate pair keep their colour, the rest is grey
      const lens = useEmbedView.getState().lens;
      const col = lens && !lens.pages.has(n.id) ? NONE_GREY : (tk && !role) || aside ? colors.muted : colorOf(n, by, METRIC_COLORS.has(by) ? metricOf(rs.current.imp, n, by) : undefined, live.current.theme);
      if (role) drawGlow(ctx, n.x, n.y, r, col, role, scale, live.current.theme === "dark");
      // the shared encoding (./encoding): selection ring or hover glow, then the type's mark; a source is a plain dot
      // until it is big enough on screen (zoom) or under the pointer, then its type glyph
      drawNodeMark(ctx, n.type, {
        x: n.x,
        y: n.y,
        r,
        color: col,
        background: colors.nodeCentre ?? colors.background,
        font: colors.font,
        ring: colors.ring,
        initials: initials.get(n.id),
        state: isSel ? "selected" : hover === n.id ? "hover" : !live.current.replay && !tk && live.current.cited.has(n.id) ? "focus" : useFavorites.getState().slugs.has(n.id) ? "favorite" : null,
        alpha,
        // a dimmed node still hides the links under it
        ground: colors.background,
        glyph: r * scale >= SOURCE_GLYPH_PX || hover === n.id,
        scale,
      });
      if (ghost) drawGhostRing(ctx, n.x, n.y, r, scale, colors);
      const sourcesBehind = !viewRef.current.sides && !tk && !live.current.replay && n.layer === "concept" && markOf(n.type) !== "person" ? viewRef.current.srcCount?.get(n.id) : undefined;
      if (sourcesBehind && r * scale >= COUNT_MIN_PX) drawSourceCount(ctx, n.x, n.y, outerRadius(n.type, r), sourcesBehind, scale, colors, alpha);
      if (live.current.replay) drawReplayMark(ctx, n.id, n.x, n.y, r, scale, alpha, live.current.replay, colors);
      if (role === "cited") {
        const no = tk?.view.citeNo.get(n.id);
        if (no) drawCiteBadge(ctx, n.x, n.y, r, no, scale, colors);
        if (useThinking.getState().hot === n.id) drawHotRing(ctx, n.x, n.y, r, scale, colors);
      }
    },
    [drawnRadius, initials],
  );

  // ---- knowledge base names: DOM labels just above each region's outline (lifted only over a page label of that
  // region that sticks out under the name), placed every frame, draggable (moves the region)
  const kbLabels = useRef(new Map<string, HTMLButtonElement>());
  const placeKbLabels = (placed: readonly { id: string; box: readonly number[] }[]) => {
    const g = fg.current;
    const el = wrap.current;
    if (!g || !el || !kbLabels.current.size) return;
    const box = el.getBoundingClientRect();
    const groups = kbGroups(g.nodes().filter((n) => !isPile(n)));
    // read every width first, then write: a width read after a style write would lay the page out once per region
    const widths = new Map([...kbLabels.current].map(([id, label]) => [id, label.offsetWidth]));
    for (const [id, label] of kbLabels.current) {
      const list = groups.get(id);
      const spot = list?.length ? kbLabelSpot(list) : null;
      const p = spot ? g.screenOf({ x: spot.x, y: spot.top }) : null;
      if (!p) {
        label.style.visibility = "hidden";
        continue;
      }
      const own = new Set(list!.map((n) => n.id));
      const x = p.x - box.left;
      const bottom = kbNameBottom(x, p.y - box.top, (widths.get(id) ?? 0) / 2, placed.filter((l) => own.has(l.id)).map((l) => l.box));
      label.style.visibility = "visible";
      label.style.transform = `translate(${x}px, ${bottom}px) translate(-50%, -100%)`;
    }
  };
  const kbDrag = useRef<{ id: string; x: number; y: number; nodes: SimNode[] } | null>(null);
  const startKbDrag = (id: string, e: React.PointerEvent) => {
    const g = fg.current;
    if (!g || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const nodes = kbGroups(g.nodes()).get(id) ?? [];
    for (const n of nodes) [n.fx, n.fy] = [n.x, n.y];
    kbDrag.current = { id, x: e.clientX, y: e.clientY, nodes };
  };
  const moveKbDrag = (e: React.PointerEvent) => {
    const d = kbDrag.current;
    const g = fg.current;
    if (!d || !g) return;
    const k = g.zoom() || 1;
    const dx = (e.clientX - d.x) / k;
    const dy = (e.clientY - d.y) / k;
    d.x = e.clientX;
    d.y = e.clientY;
    for (const n of d.nodes) {
      n.x = n.fx = (n.x as number) + dx;
      n.y = n.fy = (n.y as number) + dy;
    }
    const a = kbAnchor.current.get(d.id);
    if (a) kbAnchor.current.set(d.id, [a[0] + dx, a[1] + dy]);
    g.refresh();
  };
  const endKbDrag = () => {
    const d = kbDrag.current;
    if (!d) return;
    for (const n of d.nodes) n.fx = n.fy = undefined;   // the moved anchor holds the region where it was dropped
    kbDrag.current = null;
  };

  const drawFramePre = useCallback(
    (ctx: CanvasRenderingContext2D, scale: number) => {
      const g = fg.current;
      if (!g) return;
      // the first frame with placed pages is on screen: the "laying out" sign goes (the canvas also draws empty frames
      // before the layout has run)
      if (!paintedRef.current && Number.isFinite(g.nodes()[0]?.x)) {
        paintedRef.current = true;
        setPainted(true);
      }
      const laid = arrangedRef.current;
      if (laid) drawGuides(ctx, laid.guides, scale, rs.current.colors, live.current.theme === "dark");
      const arcs = useDecor.getState().arcs;
      const rp = live.current.replay;
      if (rp?.view.path.length) drawReplayPath(ctx, g.nodes(), rp.view.path, scale, rs.current.colors);
      const tk = live.current.think;
      if (tk?.view.web.length) {
        const all = g.nodes().filter((n) => n.x != null && n.y != null && live.current.visible.has(n.id)) as { id: string; x: number; y: number }[];
        const at = new Map(all.map((n) => [n.id, n] as const));
        tk.view.web.forEach((w, i) => {
          const about = w.about.map((id) => at.get(id)).filter((p): p is { id: string; x: number; y: number } => !!p);
          const spot = webSpot(about, all, 110, i);
          if (spot) drawWebSource(ctx, w, spot, about, scale, rs.current.colors);
        });
      }
      if (arcs?.length) drawArcs(ctx, g.nodes(), arcs, scale, rs.current.colors);
      const lens = useEmbedView.getState().lens;
      if (lens?.pairs.length) drawCandidates(ctx, g.nodes(), lens.pairs, scale, rs.current.colors.ring);
      // one outline per knowledge base when several share the canvas; no area tints (they had no legend, overlapped,
      // and put a second colour meaning under the node colouring)
      if (kbIds.length) drawKbOutlines(ctx, kbGroups(g.nodes().filter((n) => !isPile(n))), scale, rs.current.colors.muted);
      const rl = rimRef.current?.labels;
      if (rl?.length) {
        // the open clump: a soft glow on its outer dots while its list is up (no hard ring)
        const open = useRimList.getState().open;
        const d = open ? rl.find((l) => l.name === open.name)?.disc : null;
        const pins = rimRef.current?.pins;
        if (d && open && pins) drawClumpGlow(ctx, d, open.ids, pins, rs.current.colors);
        drawRimLabels(ctx, rl, scale, rs.current.colors);
      }
    },
    [names, kbIds],
  );

  const drawFramePost = useCallback(
    (ctx: CanvasRenderingContext2D) => {
      const g = fg.current;
      const el = wrap.current;
      if (!g || !el) return;
      const { colors, focus, hover, imp: score, forced, hops, pointer } = rs.current;
      const now = performance.now();
      const f = frame.current;
      const dt = f.last ? Math.min(100, now - f.last) : 16;
      f.last = now;
      const cfg = live.current.ui.lab;
      const tidy = !!arrangedRef.current && ARRANGE_QUIET.has(live.current.ui.arrange);
      const res = drawLabelLayer({
        ctx,
        // a quiet clump's papers carry no standing label (the clump is named); hover still names one. While a citation
        // is shown its two full titles are the only words on the canvas besides the clump names
        // (only the lit pages' labels give way to their full titles; the rest dim)
        nodes: g.nodes().filter((n) => !isPile(n) && (!quietRef.current.has(n.id) || n.id === rs.current.hover || rs.current.selected.has(n.id)) && !(lit().links.length && lit().ends.has(n.id)) && !pathRef.current.ends.has(n.id)),
        fitIds: coreRef.current,
        width: el.clientWidth,
        height: el.clientHeight,
        cfg,
        imp: score,
        forced,
        // an arrangement whose places say it all (shelves, a timeline, a wheel) names only the pages the user is on
        forcedOnly: tidy,
        // a replay: a page that has not happened yet has no name
        skip: grow.current.order ? unborn : undefined,
        hops,
        dim: (id) => lit().links.length > 0 || nodeOpacity(id, focus) < 0.5,
        radius,
        colors,
        areaNames: kbIds.length ? NO_NAMES : names,   // knowledge base names are the DOM labels below
        fades: fades.current,
        pointer: cfg.lens ? pointer : null,
        hovered: hover,
        dt,
        strip: stripRef.current?.rect() ?? null,
        nodeColor: (n) => {
          const u = live.current.ui;
          const by = effectiveColorBy(u.colorBy);
          return colorOf(n, by, METRIC_COLORS.has(by) ? metricOf(rs.current.imp, n, by) : undefined, live.current.theme);
        },
      });
      placeKbLabels(res.plan.placed);
      // (in a replay, an edge kept lit from before waits for its pages like any other)
      const replay = !!grow.current.order;
      const shown = replay ? lit().links.filter((l) => !unbornLink(l)) : lit().links;
      // the rings and arrow tips sit on each dot as drawn
      const zs = g.zoom();
      const drawnR = (n: SimNode) => drawnRadius(n, zs);
      const ringed = (n: SimNode) => rs.current.selected.has(n.id);
      const route = pathRef.current.links;
      if (!route.length && wordedRef.current.length) {
        const lit = new Set(shown);
        const worded = replay ? wordedRef.current.filter((l) => !unbornLink(l)) : wordedRef.current;
        drawEdgeWords(ctx, lit.size ? worded.filter((l) => !lit.has(l)) : worded, zs, rs.current.colors, edgeWord);
      }
      // (no words on a path's links: the arrows say which way each reads, and the titles stay clear)
      if (route.length) drawEdges(ctx, route, zs, rs.current.colors, drawnR, () => "", directed, PATH_WIDTH, ringed);
      if (shown.length) drawEdges(ctx, shown, zs, rs.current.colors, drawnR, edgeWord, directed, 1.5, ringed);
      else if (cite.current.link && !unbornLink(cite.current.link)) drawCite(ctx, cite.current.link, zs, rs.current.colors, drawnR);
      f.churn = f.churn * 0.9 + res.changes * (1000 / Math.max(16, dt)) * 0.1;
      rs.current.zr = res.zr;
      if (now - f.hudAt > 250) {
        f.hudAt = now;
        const vis = live.current.visible;
        const byIdNow = live.current.byId;
        let conceptsVisible = 0;
        for (const id of vis) if (byIdNow.get(id)?.layer === "concept") conceptsVisible++;
        const onScreenLabels = res.plan.placed.filter((p) => p.box[2] > 0 && p.box[0] < el.clientWidth && p.box[3] > 0 && p.box[1] < el.clientHeight);
        useLabHud.getState().set({
          zoom: res.zr,
          labels: res.plan.shownOnScreen,
          onScreen: res.plan.onScreen,
          concepts: onScreenLabels.filter((p) => p.n.layer === "concept").length,
          conceptsVisible,
          coverage: res.plan.coverage,
          dropped: res.plan.dropped,
          churn: f.churn,
          minPx: res.plan.minPx,
        });
      }
      // fades and the churn readout need frames even when force-graph would pause its redraw
      if ((res.animating || f.churn > 0.2) && !f.raf) {
        f.raf = requestAnimationFrame(() => {
          f.raf = 0;
          fg.current?.refresh();
        });
      }
    },
    [radius, names, kbIds],
  );

  const drawLinkAfter = useCallback((l: SimLink, ctx: CanvasRenderingContext2D, scale: number) => {
    if (l.kind !== "shared" || scale < 1.6 || live.current.ui.hiddenLinkKinds.has(l.kind)) return;
    const a = l.source as SimNode;
    const b = l.target as SimNode;
    if (typeof a === "string" || typeof b === "string" || a.x == null || b.x == null || a.y == null || b.y == null) return;
    if (unborn(a.id) || unborn(b.id)) return;
    ctx.save();
    ctx.font = `${Math.max(2.5, 9 / scale)}px ${rs.current.colors.font}`;
    ctx.fillStyle = rs.current.colors.muted;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(l.shared ?? 1), (a.x + b.x) / 2, (a.y + b.y) / 2);
    ctx.restore();
  }, []);

  const linkColor = useCallback((l: SimLink) => {
    const { focus, prevFocus, fadeT, colors } = rs.current;
    const a = endId(l.source);
    const b = endId(l.target);
    // the meaning map: position carries the meaning, so links stay a faint trace (not the force layout's web)
    const fade = useDecor.getState().linkFade?.(a, b) ?? 1;
    if (unborn(a) || unborn(b)) return withAlpha(colors.link, 0);
    const mapEdge = useEmbedView.getState().view === "map" ? MAP_EDGE : arrangedRef.current ? ARRANGE_EDGE[live.current.ui.arrange] * (arrangedRef.current.edge?.(a, b) ?? 1) : 1;
    // a hidden kind keeps its place in the layout and is simply not drawn
    if (live.current.ui.hiddenLinkKinds.has(l.kind)) return withAlpha(colors.link, 0);
    // a popped source brings only its links to the answer's pages (flag show-thinking)
    const tk = live.current.think;
    if (tk && (tk.pop.has(a) || tk.pop.has(b)) && !tk.links.has(linkKey(a, b))) return withAlpha(colors.link, 0);
    const hot = lit().links;
    const base = (rimRef.current && l.kind === "cites" ? RIM_EDGE : live.current.ui.linkOpacity * calmEdge(k.current) * mapEdge) * (hot.length && !hot.includes(l) ? 0.25 : 1);
    return withAlpha(colors.link, fade * fadedLinkOpacity(a, b, focus, prevFocus, fadeT, base, l.kind));
  }, [lit, unborn]);
  // read per frame, so a link's weight follows the zoom (./edgeWeight)
  const linkWidth = useCallback((l: SimLink) => edgeWidth(l.kind, l.shared, k.current), []);
  const linkLabel = useCallback(
    (l: SimLink) => (l.kind === "shared" && !live.current.ui.hiddenLinkKinds.has(l.kind) && !unbornLink(l) ? `${l.shared} shared source${l.shared === 1 ? "" : "s"}` : ""),
    [unbornLink],
  );

  const onZoom = useCallback((z: number) => {
    k.current = z;
  }, []);

  const onEngineStop = useCallback(() => {
    if (!pendingFit.current) return;
    pendingFit.current = false;
    // the first frame is framed at once: a zoom animation on load is motion that explains nothing
    fit(framed.current ? 400 : 0);
  }, [fit]);

  const onNodeHover = useCallback(
    (n: SimNode | null) => {
      if (live.current.ui.magnet) return;
      setHover(n && !unborn(n.id) ? n.id : null);
    },
    [setHover, unborn],
  );

  return (
    <div
      ref={wrap}
      data-testid="graph-canvas"
      onMouseMove={rimHover}
      onMouseLeave={() => {
        setLens(null);
        if (!cite.current.pinned) setCite(null);
      }}
      className={cn(
        "relative size-full [&.graph-pointer_canvas]:cursor-pointer",
        ui.magnet && "[&:not(.graph-pointer)_canvas]:[cursor:var(--magnet-cursor,default)]",
        className,
      )}
    >
      {!painted && data.nodes.length > LAYOUT_SIGN_MIN && (
        <p role="status" data-layout-sign className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">
          Laying out {data.nodes.length} pages…
        </p>
      )}
      <ForceGraph
        ref={fg}
        className="size-full"
        data={data}
        forces={{ charge: rim ? RIM_CHARGE : (viewForces?.charge ?? ui.charge), linkDistance: viewForces?.linkDistance ?? ui.linkDistance, gravity: rim ? 0 : (viewForces?.gravity ?? ui.gravity) }}
        arrows={ui.arrows}
        citeArc={!!rim}
        nodeRadius={drawnRadius}
        inert={growing ? inert : undefined}
        drawNode={drawNode}
        drawFramePost={drawFramePost}
        drawFramePre={drawFramePre}
        anchor={anchor}
        drawLinkAfter={drawLinkAfter}
        linkColor={linkColor}
        linkWidth={linkWidth}
        linkLabel={linkLabel}
        onNodeHover={onNodeHover}
        onNodeClick={onNodeClick}
        onLinkClick={(ev, under) => {
          // (in a replay, a link that has not happened yet is not there to click)
          const l = under && !unbornLink(under) ? under : undefined;
          // a click on a dot is the dot's, even where a lit edge runs into it
          const dot = screenNodes().find((n) => onDot([n], ev.clientX, ev.clientY, DOT_SLACK_PX));
          if (dot) return clickNode(dot.id, ev);
          // the lit edge is the one the click means (force-graph's own pick can lag a frame behind the pointer), unless the
          // lit edge is about to change: then the edge under the pointer is
          const settled = cite.current.pending === undefined;
          const e = (settled && cite.current.link) || l;
          if (e && clickEdge(e, ev)) return;
          if (rim && l?.kind === "cites") setCite(l, true);
          else onNearMiss(ev);
        }}
        onBackgroundClick={onNearMiss}
        onZoom={onZoom}
        onEngineStop={onEngineStop}
        onNodeDragEnd={(n) => adoptPin(arrangePins.current, n)}
      />
      <canvas ref={overlay} aria-hidden className="pointer-events-none absolute inset-0 size-full" />
      {lens && (
        // Citations by meaning: over a clump, a magnifier opens its list (search, sort)
        <button
          type="button"
          aria-label={`Explore ${lens.name}: ${lens.ids.length} uncited papers`}
          title={`Explore ${lens.name}`}
          data-testid="clump-lens"
          className="pointer-events-auto absolute z-[6] grid size-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border bg-card text-muted-foreground shadow-[var(--shadow)] transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ left: lens.left, top: lens.top }}
          onClick={() => useRimList.getState().show(lens.name, lens.ids)}
        >
          <Search aria-hidden className="size-4" strokeWidth={1.6} />
        </button>
      )}
      {replay && <ReplayLegend atEnd={replay.view.atEnd} />}
      {think && <ThinkingLegend web={think.view.web.length > 0} />}
      {kbIds.map((id) => (
        <button
          key={id}
          type="button"
          ref={(el) => void (el ? kbLabels.current.set(id, el) : kbLabels.current.delete(id))}
          data-kb-region={id}
          title="Drag to move this knowledge base"
          className="absolute left-0 top-0 cursor-grab touch-none select-none whitespace-nowrap rounded px-1 text-sm font-bold uppercase tracking-wide text-muted-foreground hover:text-foreground active:cursor-grabbing"
          style={{ visibility: "hidden" }}
          onPointerDown={(e) => startKbDrag(id, e)}
          onPointerMove={moveKbDrag}
          onPointerUp={endKbDrag}
          onPointerCancel={endKbDrag}
        >
          {model.kbs?.find((k) => k.id === id)?.name ?? id}
        </button>
      ))}
    </div>
  );
});
