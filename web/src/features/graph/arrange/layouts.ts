/**
 * Arrangements: other ways to lay the drawn pages out than the force web, for a graph too dense to read as a web.
 * Each is a pure function of the drawn pages: it returns one place per page and the guides (names, rules, rings)
 * that explain the picture. The canvas pins the pages there and draws the guides under them; the links, the marks,
 * the colours, the labels and every interaction stay as they are.
 */
export const ARRANGE_IDS = ["web", "islands", "hubs", "shelves", "timeline", "spiral", "wheel", "orbit"] as const;
export type Arrange = (typeof ARRANGE_IDS)[number];
export const isArrange = (v: unknown): v is Arrange => typeof v === "string" && (ARRANGE_IDS as readonly string[]).includes(v);

/** A view that places the pages itself, so a chosen arrangement rests while it is open. */
export type ArrangeRest = "map" | "citations" | "libraries";
export const ARRANGE_REST: Readonly<Record<ArrangeRest, string>> = {
  map: "The meaning map places the pages itself. Your arrangement returns when you leave the map.",
  citations: "The Citations view places the pages itself. Your arrangement returns when you leave it.",
  libraries: "Several libraries are open, each in its own region. An arrangement applies to one library.",
};

export interface ArrangeOption {
  id: Arrange;
  label: string;
  /** one line: what the picture answers */
  hint: string;
}

export const ARRANGE_OPTIONS: readonly ArrangeOption[] = [
  { id: "web", label: "Web", hint: "What is connected to what." },
  { id: "islands", label: "Islands", hint: "One island per theme: how big each is." },
  { id: "hubs", label: "Hubs", hint: "Each big idea, with the pages around it." },
  { id: "shelves", label: "Shelves", hint: "A shelf per theme, counted by page type." },
  { id: "timeline", label: "Timeline", hint: "Left to right by date, a lane per theme." },
  { id: "spiral", label: "Spiral", hint: "The reading order, winding outwards." },
  { id: "wheel", label: "Wheel", hint: "A slice per theme, a ring per page type." },
  { id: "orbit", label: "Orbit", hint: "One page, its links in rings around it." },
];

/** The arrangements that place pages by date: offered only to a library whose sources carry dates (./when). */
export const ARRANGE_DATED: ReadonlySet<Arrange> = new Set<Arrange>(["timeline", "spiral"]);

/** The arrangement a number key chooses: 1 for the first in the list, 8 for the last. */
export const arrangeKey = (id: Arrange): string => String(ARRANGE_IDS.indexOf(id) + 1);
export const arrangeOfKey = (key: string): Arrange | null => (/^[1-9]$/.test(key) ? ARRANGE_IDS[Number(key) - 1] ?? null : null);

/** What an arrangement needs to know about a page; the canvas supplies it from the drawn node. */
export interface ArrangeNode {
  id: string;
  type: string;
  /** radius in graph units */
  r: number;
  /** the group the page belongs to (its theme's name) */
  group: string;
  /** larger = more important */
  score: number;
  /** when the page happened (epoch ms), or null */
  when: number | null;
}

export interface ArrangeInput {
  nodes: readonly ArrangeNode[];
  /** groups in the legend's order; a group not listed sorts last */
  groupOrder: readonly string[];
  groupColor: (group: string) => string;
  /** page types in reading order, and each one's plural name */
  typeOrder: readonly string[];
  typeLabel: (type: string) => string;
  neighbors: (id: string) => readonly string[];
  /** Orbit's centre: a drawn page id, or null for the most important page */
  centre?: string | null;
  /** a page's name, for a hub's caption */
  title?: (id: string) => string;
}

export type Guide =
  /** a name: `size` region (a theme), axis (a year, a ring) or small (a section) */
  | { kind: "label"; x: number; y: number; text: string; sub?: string; align: "center" | "left" | "right"; size: "region" | "axis" | "small"; color?: string; baseline?: "top" | "middle" | "bottom"; /** turned about (x, y), in radians: a word written along a curve */ angle?: number }
  | { kind: "line"; x0: number; y0: number; x1: number; y1: number }
  /** a thread the pages are strung on, as x, y pairs */
  | { kind: "path"; points: readonly number[] }
  | { kind: "ring"; x: number; y: number; r: number }
  /** a soft ground under a group of pages, in the group's colour */
  | { kind: "blob"; x: number; y: number; r: number; color: string }
  | { kind: "band"; x0: number; y0: number; x1: number; y1: number; color: string };

export interface ArrangeResult {
  pos: Map<string, readonly [number, number]>;
  guides: Guide[];
  /** how much of the arrangement's link opacity one link keeps (default 1): Orbit lights the links that lead outwards */
  edge?: (a: string, b: string) => number;
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const byScore = (a: ArrangeNode, b: ArrangeNode) => b.score - a.score || a.id.localeCompare(b.id);

/** The 90th-percentile radius: the cell every tidy grid is cut to, so a few large pages do not stretch it. */
export function cellOf(nodes: readonly ArrangeNode[], gap = 5): number {
  if (!nodes.length) return 16;
  const rs = nodes.map((n) => n.r).sort((a, b) => a - b);
  return 2 * rs[Math.min(rs.length - 1, Math.floor(rs.length * 0.9))]! + gap;
}

/** Groups in the given order, the unlisted ones after them by size; each group's pages most important first. */
export function grouped(nodes: readonly ArrangeNode[], order: readonly string[]): { group: string; nodes: ArrangeNode[] }[] {
  const by = new Map<string, ArrangeNode[]>();
  for (const n of nodes) {
    const list = by.get(n.group);
    if (list) list.push(n);
    else by.set(n.group, [n]);
  }
  const rank = new Map(order.map((g, i) => [g, i] as const));
  return [...by]
    .map(([group, list]) => ({ group, nodes: list.sort(byScore) }))
    .sort((a, b) => (rank.get(a.group) ?? 1e6) - (rank.get(b.group) ?? 1e6) || b.nodes.length - a.nodes.length || a.group.localeCompare(b.group));
}

/**
 * A sunflower disc: pages spiral out from the middle, the most important first; each sits where the area used so far
 * ends, so large and small pages pack without overlap. Returns the places round (0, 0) and the disc's radius.
 */
export function sunflower(nodes: readonly ArrangeNode[], gap = 3): { at: [number, number][]; r: number } {
  const at: [number, number][] = [];
  let area = 0;
  let reach = 0;
  nodes.forEach((n, i) => {
    const cell = n.r + gap;
    // a page's own area before its place: the first sits at the centre, the rest just outside what is already used
    const rho = i === 0 ? 0 : Math.sqrt(area + cell * cell) * 1.08;
    area += cell * cell * 1.21;
    at.push([rho * Math.cos(i * GOLDEN), rho * Math.sin(i * GOLDEN)]);
    reach = Math.max(reach, rho + n.r);
  });
  return { at, r: reach };
}

/** An island's footprint: its disc, and the box of its name standing on top of the disc (all in graph units). */
export interface Slot {
  r: number;
  /** the name's width and height */
  w: number;
  h: number;
}

const boxHitsDisc = (bx: number, top: number, w: number, h: number, cx: number, cy: number, r: number): boolean => {
  const nx = Math.max(bx - w / 2, Math.min(cx, bx + w / 2));
  const ny = Math.max(top, Math.min(cy, top + h));
  return Math.hypot(cx - nx, cy - ny) < r;
};

/**
 * Islands packed round the first: each next one takes the free spot nearest the middle (a spiral search). Free means
 * that neither its disc nor its name touches another island's disc or name, so every name can be read.
 */
export function packSlots(slots: readonly Slot[], gap: number): [number, number][] {
  const out: [number, number][] = [];
  const clash = (i: number, x: number, y: number, j: number): boolean => {
    const a = slots[i]!;
    const b = slots[j]!;
    const [ox, oy] = out[j]!;
    if (Math.hypot(x - ox, y - oy) < a.r + b.r + gap) return true;
    const topA = y - a.r - a.h;
    const topB = oy - b.r - b.h;
    if (boxHitsDisc(x, topA, a.w, a.h, ox, oy, b.r + gap / 2)) return true;
    if (boxHitsDisc(ox, topB, b.w, b.h, x, y, a.r + gap / 2)) return true;
    return Math.abs(x - ox) < (a.w + b.w) / 2 + gap / 2 && topA < topB + b.h + gap / 4 && topB < topA + a.h + gap / 4;
  };
  slots.forEach((slot, i) => {
    if (i === 0) return void out.push([0, 0]);
    const step = Math.max(4, slot.r / 6);
    for (let t = 0; ; t++) {
      const rho = step * Math.sqrt(t) * 2.2;
      const a = t * GOLDEN;
      // wider than tall: the canvas is a landscape
      const x = rho * Math.cos(a) * 1.35;
      const y = rho * Math.sin(a) * 0.8;
      let free = true;
      for (let j = 0; j < i && free; j++) free = !clash(i, x, y, j);
      if (free || t > 40_000) return void out.push([x, y]);
    }
  });
  return out;
}

/** The screen the islands are packed for (px): names keep their size on screen, so their room depends on the zoom. */
const ISLAND_VIEW = { w: 1100, h: 640 } as const;
/** A theme's name on screen (px): about seven px a letter in the region size, plus the count beside it. */
const nameWidth = (text: string, count: number) => text.length * 7.3 + String(count).length * 7 + 18;
const NAME_H = 22;

/** One disc of a picture of discs: its caption, its ground's colour and its pages (the first sits in the middle). */
interface Disc {
  name: string;
  color: string;
  nodes: readonly ArrangeNode[];
}

/** Discs packed round the first, each a sunflower on a soft ground with its counted name on top. */
function discs(list: readonly Disc[]): ArrangeResult {
  const pos = new Map<string, readonly [number, number]>();
  const guides: Guide[] = [];
  const flowers = list.map((d) => sunflower(d.nodes));
  const pad = 14;
  // the names' room depends on the zoom the picture is framed at, which depends on the packing: two rounds settle it
  let scale = 0.6;
  let centres: [number, number][] = [];
  for (let round = 0; round < 3; round++) {
    const slots = list.map((d, i) => ({ r: flowers[i]!.r + pad, w: nameWidth(d.name, d.nodes.length) / scale, h: NAME_H / scale }));
    centres = packSlots(slots, 26);
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    centres.forEach(([x, y], i) => {
      const half = Math.max(slots[i]!.r, slots[i]!.w / 2);
      x0 = Math.min(x0, x - half);
      x1 = Math.max(x1, x + half);
      y0 = Math.min(y0, y - slots[i]!.r - slots[i]!.h);
      y1 = Math.max(y1, y + slots[i]!.r);
    });
    const next = Math.min(1.4, ISLAND_VIEW.w / Math.max(1, x1 - x0), ISLAND_VIEW.h / Math.max(1, y1 - y0));
    if (Math.abs(next - scale) < 0.03) break;
    scale = next;
  }
  list.forEach((d, i) => {
    const [cx, cy] = centres[i]!;
    const f = flowers[i]!;
    d.nodes.forEach((n, j) => pos.set(n.id, [cx + f.at[j]![0], cy + f.at[j]![1]]));
    guides.push({ kind: "blob", x: cx, y: cy, r: f.r + pad, color: d.color });
    guides.push({ kind: "label", x: cx, y: cy - f.r - pad - 5, text: d.name, sub: String(d.nodes.length), align: "center", size: "region", baseline: "bottom" });
  });
  return { pos, guides };
}

/** Islands: one sunflower disc per group on a soft ground of the group's colour, the largest in the middle. */
export function islands(input: ArrangeInput): ArrangeResult {
  // the largest group first, so it takes the middle whatever the legend's order
  const groups = grouped(input.nodes, input.groupOrder).sort((a, b) => b.nodes.length - a.nodes.length);
  return discs(groups.map((g) => ({ name: g.group, color: input.groupColor(g.group), nodes: g.nodes })));
}

/** The caption of the pages no hub gathers. */
export const NO_HUB = "Not near a hub";
const shorten = (text: string, max = 30) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}\u2026` : text);

/**
 * Hubs: the most linked pages, each in the middle of the pages that gather round it. The hubs are chosen one by one,
 * each the page that links to the most pages no earlier hub reaches, so two hubs do not tell the same story. A page
 * joins the hub it links to (of several, the one it shares the most links with); a page two links away follows its
 * neighbours; the rest wait in a disc of their own. Only the links between a page and its hub stay strong.
 */
export function hubs(input: ArrangeInput): ArrangeResult {
  const byId = new Map(input.nodes.map((n) => [n.id, n] as const));
  const near = new Map(input.nodes.map((n) => [n.id, new Set(input.neighbors(n.id).filter((j) => j !== n.id && byId.has(j)))] as const));
  const want = Math.max(3, Math.min(18, Math.round(Math.sqrt(input.nodes.length) / 1.8)));
  const reached = new Set<string>();
  const chosen: ArrangeNode[] = [];
  while (chosen.length < want) {
    let best: ArrangeNode | null = null;
    let gain = 0;
    for (const n of input.nodes) {
      if (chosen.includes(n)) continue;
      let g = 0;
      for (const j of near.get(n.id)!) if (!reached.has(j)) g++;
      if (g > gain || (g === gain && g > 0 && best && byScore(n, best) < 0)) {
        best = n;
        gain = g;
      }
    }
    // a hub that would gather two pages is a pair, not a hub
    if (!best || gain < 3) break;
    chosen.push(best);
    reached.add(best.id);
    for (const j of near.get(best.id)!) reached.add(j);
  }
  const hubIds = new Set(chosen.map((h) => h.id));
  const hubOf = new Map<string, string>();
  const shared = (a: string, b: string) => {
    let k = 0;
    for (const j of near.get(a)!) if (near.get(b)!.has(j)) k++;
    return k;
  };
  for (const n of input.nodes) {
    if (hubIds.has(n.id)) continue;
    let best: string | null = null;
    let most = -1;
    for (const j of near.get(n.id)!) {
      if (!hubIds.has(j)) continue;
      const k = shared(n.id, j);
      if (k > most || (k === most && byScore(byId.get(j)!, byId.get(best!)!) < 0)) {
        best = j;
        most = k;
      }
    }
    if (best) hubOf.set(n.id, best);
  }
  // a page two (or three) links from a hub goes where most of its neighbours went
  for (let round = 0; round < 2; round++) {
    const next = new Map<string, string>();
    for (const n of input.nodes) {
      if (hubIds.has(n.id) || hubOf.has(n.id)) continue;
      const votes = new Map<string, number>();
      for (const j of near.get(n.id)!) {
        const h = hubOf.get(j);
        if (h) votes.set(h, (votes.get(h) ?? 0) + 1);
      }
      const top = [...votes].sort((a, b) => b[1] - a[1] || byScore(byId.get(a[0])!, byId.get(b[0])!))[0];
      if (top) next.set(n.id, top[0]);
    }
    if (!next.size) break;
    for (const [id, h] of next) hubOf.set(id, h);
  }
  const members = new Map<string, ArrangeNode[]>(chosen.map((h) => [h.id, []]));
  const loose: ArrangeNode[] = [];
  for (const n of input.nodes) {
    if (hubIds.has(n.id)) continue;
    const h = hubOf.get(n.id);
    if (h) members.get(h)!.push(n);
    else loose.push(n);
  }
  const title = input.title ?? ((id: string) => id);
  const list: Disc[] = chosen
    .map((h) => ({ name: shorten(title(h.id)), color: input.groupColor(h.group), nodes: [h, ...members.get(h.id)!.sort(byScore)] }))
    .sort((a, b) => b.nodes.length - a.nodes.length);
  if (loose.length) list.push({ name: NO_HUB, color: input.groupColor(""), nodes: loose.sort(byScore) });
  const out = discs(list);
  // the hub itself is ringed: the disc is named after it, so its own name is not written a second time
  for (const h of chosen) {
    const at = out.pos.get(h.id);
    if (at) out.guides.push({ kind: "ring", x: at[0], y: at[1], r: h.r + 3.5 });
  }
  const edge = (a: string, b: string) => (hubOf.get(a) === b || hubOf.get(b) === a ? 1.6 : 0.12);
  return { ...out, edge };
}

/** The types present, in reading order (an unlisted type last). */
function typesIn(nodes: readonly ArrangeNode[], order: readonly string[]): string[] {
  const rank = new Map(order.map((t, i) => [t, i] as const));
  return [...new Set(nodes.map((n) => n.type))].sort((a, b) => (rank.get(a) ?? 1e6) - (rank.get(b) ?? 1e6) || a.localeCompare(b));
}

/**
 * Shelves: a shelf per group and, on it, a block of dots per page type, most important first. Every type starts at
 * the same place on every shelf, so a column reads down the themes and a shelf reads across the types: the library
 * as a counted table. The blocks are as deep as keeps the whole picture about as wide as a screen.
 */
export function shelves(input: ArrangeInput): ArrangeResult {
  const pos = new Map<string, readonly [number, number]>();
  const guides: Guide[] = [];
  const groups = grouped(input.nodes, input.groupOrder);
  if (!groups.length) return { pos, guides };
  const cell = cellOf(input.nodes);
  const types = typesIn(input.nodes, input.typeOrder);
  const counts = groups.map((g) => types.map((t) => g.nodes.reduce((k, n) => k + (n.type === t ? 1 : 0), 0)));
  const most = types.map((_, ti) => Math.max(...counts.map((c) => c[ti]!)));
  const gapX = 2.5;
  const gapY = 1.3;
  // `deep` = dots a block may stack before it widens: the depth whose picture is nearest a screen's shape
  const shape = (deep: number) => {
    const cols = most.map((m) => Math.max(1, Math.ceil(m / deep)));
    const w = cols.reduce((k, c) => k + c + gapX, 0);
    const h = counts.reduce((k, c) => k + Math.max(...c.map((n, ti) => Math.ceil(n / cols[ti]!))) + gapY, 0);
    return { cols, ratio: w / Math.max(1, h) };
  };
  let best = shape(1);
  for (let deep = 2; deep <= 24; deep++) {
    const s = shape(deep);
    if (Math.abs(Math.log(s.ratio / 1.5)) < Math.abs(Math.log(best.ratio / 1.5))) best = s;
  }
  const lefts: number[] = [];
  let x = 0;
  best.cols.forEach((c) => {
    lefts.push(x);
    x += (c + gapX) * cell;
  });
  const width = x - gapX * cell;
  types.forEach((t, ti) => guides.push({ kind: "label", x: lefts[ti]!, y: -cell * 0.9, text: input.typeLabel(t), align: "left", size: "small", baseline: "bottom" }));
  let y = 0;
  groups.forEach((g, gi) => {
    const rows = Math.max(1, ...counts[gi]!.map((n, ti) => Math.ceil(n / best.cols[ti]!)));
    guides.push({ kind: "label", x: -1.6 * cell, y: y + (rows * cell) / 2, text: g.group, sub: String(g.nodes.length), align: "right", size: "axis", baseline: "middle", color: input.groupColor(g.group) });
    types.forEach((t, ti) => {
      g.nodes.filter((n) => n.type === t).forEach((n, i) => {
        pos.set(n.id, [lefts[ti]! + (i % best.cols[ti]!) * cell + cell / 2, y + Math.floor(i / best.cols[ti]!) * cell + cell / 2]);
      });
    });
    y += rows * cell;
    // the board the shelf stands on
    guides.push({ kind: "line", x0: -cell, y0: y + (gapY * cell) / 2, x1: width + cell * 0.5, y1: y + (gapY * cell) / 2 });
    y += gapY * cell;
  });
  return { pos, guides };
}

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const dayName = (t: number) => {
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

/**
 * The marks on a timeline's axis between `t0` and `t1`: a rule per year; when fewer than two years' starts fall in
 * range (a library gathered within one year), a rule per month or quarter instead; and when even those are too few to
 * read a scale from (a few weeks), the first and the last day by name.
 */
export function timeTicks(t0: number, t1: number): { t: number; text: string; end?: "first" | "last" }[] {
  const years: { t: number; text: string }[] = [];
  for (let yr = new Date(t0).getUTCFullYear(); yr <= new Date(t1).getUTCFullYear() + 1; yr++) {
    const t = Date.UTC(yr, 0, 1);
    if (t >= t0 - 40 * DAY && t <= t1 + 40 * DAY) years.push({ t, text: String(yr) });
  }
  if (years.length >= 2) return years;
  const months: { t: number; text: string }[] = [];
  const from = new Date(t0 - 10 * DAY);
  const count = (new Date(t1 + 10 * DAY).getUTCFullYear() - from.getUTCFullYear()) * 12 + new Date(t1 + 10 * DAY).getUTCMonth() - from.getUTCMonth() + 1;
  // more than a year of months would crowd the axis: quarters then
  const every = count > 12 ? 3 : 1;
  for (let i = 0; i <= count; i++) {
    const t = Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1);
    const d = new Date(t);
    if (t < t0 - 10 * DAY || t > t1 + 10 * DAY || d.getUTCMonth() % every) continue;
    // the year is said once, on the first mark, and again where it turns
    months.push({ t, text: !months.length || d.getUTCMonth() === 0 ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : MONTHS[d.getUTCMonth()]! });
  }
  if (months.length >= 2) return months;
  return t1 - t0 < DAY ? [{ t: t0, text: dayName(t0), end: "first" }] : [{ t: t0, text: dayName(t0), end: "first" }, { t: t1, text: dayName(t1), end: "last" }];
}

/**
 * Timeline: time runs left to right, each group has a lane, and pages that share a moment stack away from the lane's
 * middle (the most important nearest it). Pages without a date wait in a block before the first year. The picture is
 * stretched until it is about as wide as a screen, so a busy month spreads out instead of piling up.
 */
export function timeline(input: ArrangeInput): ArrangeResult {
  const groups = grouped(input.nodes, input.groupOrder);
  const dated = input.nodes.filter((n) => n.when != null).map((n) => n.when!);
  if (!groups.length || !dated.length) return shelves(input);
  const cell = cellOf(input.nodes, 4);
  const t0 = Math.min(...dated);
  const t1 = Math.max(...dated);
  const span = Math.max(DAY, t1 - t0);
  const ticks = timeTicks(t0, t1);
  const laneGap = 1.6 * cell;
  const lay = (width: number) => {
    const pos = new Map<string, readonly [number, number]>();
    const guides: Guide[] = [];
    const xOf = (t: number) => ((t - t0) / span) * width;
    const lanes: { group: string; count: number; mid: number; top: number; bottom: number; undated: ArrangeNode[]; rows: number }[] = [];
    let y = 0;
    for (const g of groups) {
      // place the important first, so they keep the lane's middle; a page takes the nearest free step off the middle.
      // A step is taken where a page already sits within a cell of it: looked up by the step and a cell-wide column
      // (which holds one page at most), and a moment many pages share resumes where its last page stopped looking.
      const taken = new Map<string, number>();
      const tried = new Map<number, number>();
      const steps = new Map<string, { x: number; k: number }>();
      for (const n of g.nodes) {
        if (n.when == null) continue;
        const x = xOf(n.when);
        const col = Math.floor(x / cell);
        const free = (k: number) => [col - 1, col, col + 1].every((c) => Math.abs((taken.get(`${k}:${c}`) ?? Infinity) - x) >= cell);
        let k = 0;
        let i = tried.get(x) ?? 0;
        for (; ; i++) {
          // 0, +1, -1, +2, -2, ...
          k = i === 0 ? 0 : i % 2 ? (i + 1) / 2 : -i / 2;
          if (free(k)) break;
        }
        tried.set(x, i + 1);
        taken.set(`${k}:${col}`, x);
        steps.set(n.id, { x, k });
      }
      const ks = [...steps.values()].map((s) => s.k);
      const up = Math.max(1, -Math.min(0, ...ks));
      const down = Math.max(1, ...ks);
      const mid = y + up * cell;
      for (const [id, s] of steps) pos.set(id, [s.x, mid + s.k * cell]);
      lanes.push({ group: g.group, count: g.nodes.length, mid, top: y - cell * 0.7, bottom: mid + down * cell + cell * 0.7, undated: g.nodes.filter((n) => n.when == null), rows: up + down + 1 });
      y = mid + down * cell + laneGap;
    }
    // the pages without a date: a block as tall as the lane, as wide as it needs, right of the lane's name
    const blockRight = -3 * cell;
    const widest = Math.max(0, ...lanes.map((l) => Math.ceil(l.undated.length / l.rows)));
    const left = blockRight - widest * cell - (widest ? cell : 0);
    for (const l of lanes) {
      const cols = Math.ceil(l.undated.length / l.rows);
      l.undated.forEach((n, i) => {
        const col = Math.floor(i / l.rows);
        const row = i % l.rows;
        pos.set(n.id, [blockRight - (cols - 1 - col) * cell - cell / 2, l.mid + (row - (l.rows - 1) / 2) * cell]);
      });
      guides.push({ kind: "band", x0: left, y0: l.top, x1: width + cell, y1: l.bottom, color: input.groupColor(l.group) });
      guides.push({ kind: "label", x: left - cell, y: l.mid, text: l.group, sub: String(l.count), align: "right", size: "axis", baseline: "middle", color: input.groupColor(l.group) });
    }
    const bottom = y - laneGap + cell;
    // a rule and a name per year (per month, or the two ends, where the dates span less: ./timeTicks)
    for (const tick of ticks) {
      const x = xOf(tick.t);
      guides.push({ kind: "line", x0: x, y0: -2.2 * cell, x1: x, y1: bottom });
      // the last day's name reads leftwards from its rule, so it stays over the pages
      guides.push({ kind: "label", x: tick.end === "last" ? x - 6 : x + 6, y: -2.4 * cell, text: tick.text, align: tick.end === "last" ? "right" : "left", size: "axis", baseline: "bottom" });
    }
    if (widest) guides.push({ kind: "label", x: blockRight - (widest * cell) / 2, y: -2.4 * cell, text: "No date", align: "center", size: "small", baseline: "bottom" });
    return { pos, guides, ratio: (width - left) / Math.max(cell, bottom) };
  };
  let width = 1200;
  let out = lay(width);
  for (let round = 0; round < 16 && out.ratio < 1.45; round++) {
    width *= 1.12;
    out = lay(width);
  }
  return { pos: out.pos, guides: out.guides };
}

/** The screen a spiral is laid out for (px): the words along it keep their size on screen, so their room depends on the zoom. */
const SPIRAL_VIEW = 620;

/**
 * Spiral: every page in the order it happened, winding clockwise out of the middle from the top, a page a step. The
 * years (or months: ./timeTicks) are written along the track where each begins, in a gap left for the word. Pages
 * without a date fill the middle, the most important first; a library without any date is that disc alone.
 */
export function spiral(input: ArrangeInput): ArrangeResult {
  const dated = input.nodes.filter((n) => n.when != null).sort((a, b) => a.when! - b.when! || byScore(a, b));
  const undated = input.nodes.filter((n) => n.when == null).sort(byScore);
  const core = sunflower(undated);
  const cell = cellOf(input.nodes, 3);
  const lay = (scale: number) => {
    const pos = new Map<string, readonly [number, number]>();
    const guides: Guide[] = [];
    undated.forEach((n, i) => pos.set(n.id, core.at[i]!));
    if (!dated.length) return { pos, guides, reach: core.r };
    // a turn is far enough from the last to read as a turn, and for a word between the pages
    const pitch = Math.max(cell * 1.5, 17 / scale);
    const b = pitch / (2 * Math.PI);
    const from = Math.max(2.5 * cell, undated.length ? core.r + 2.4 * cell : 0);
    const first = dated[0]!.when!;
    const ticks = timeTicks(first, dated[dated.length - 1]!.when!).filter((t) => t.end !== "last" && t.t <= dated[dated.length - 1]!.when!);
    // the track opens with a word: the first page's month, when no mark falls on it
    if (!ticks.length || ticks[0]!.t > first) ticks.unshift({ t: first, text: `${MONTHS[new Date(first).getUTCMonth()]} ${new Date(first).getUTCFullYear()}` });
    let theta = 0;
    let next = 0;
    const at = (th: number): [number, number, number] => {
      const r = from + b * th;
      const a = -Math.PI / 2 + th;
      return [r * Math.cos(a), r * Math.sin(a), r];
    };
    for (const n of dated) {
      // the last mark this page has passed: a library that starts in March says its first month once
      let word: string | null = null;
      while (next < ticks.length && ticks[next]!.t <= n.when!) word = ticks[next++]!.text;
      if (word) {
        const room = (word.length * 7.4 + 14) / scale;
        const r = from + b * theta;
        const mid = theta + room / 2 / r;
        const [x, y] = at(mid);
        // along the track, turned so that it is never upside down
        let turn = mid % (2 * Math.PI);
        if (turn > Math.PI / 2 && turn < (3 * Math.PI) / 2) turn += Math.PI;
        guides.push({ kind: "label", x, y, text: word, align: "center", size: "axis", baseline: "middle", angle: turn });
        theta += room / r;
      }
      const [x, y, r] = at(theta);
      pos.set(n.id, [x, y]);
      theta += cell / r;
    }
    // the thread the pages are strung on, so the order reads even where two turns run close
    const thread: number[] = [];
    for (let th = 0; th < theta; th += 0.07) thread.push(...at(th).slice(0, 2));
    thread.push(...at(Math.max(0, theta - cell / (from + b * theta))).slice(0, 2));
    guides.unshift({ kind: "path", points: thread });
    if (undated.length) guides.push({ kind: "label", x: 0, y: -core.r - 0.5 * cell, text: "No date", align: "center", size: "small", baseline: "bottom" });
    return { pos, guides, reach: from + b * theta };
  };
  // the words' room depends on the zoom the picture is framed at, which depends on their room: two rounds settle it
  let scale = 1;
  let out = lay(scale);
  for (let round = 0; round < 2; round++) {
    const fit = Math.min(1.4, SPIRAL_VIEW / Math.max(1, 2 * out.reach));
    if (Math.abs(fit - scale) < 0.03) break;
    scale = fit;
    out = lay(scale);
  }
  return { pos: out.pos, guides: out.guides };
}

/** One slice of a ring band: rows of pages from radius `from` outwards, each row centred in the slice, a cell apart along the arc. */
function sliceFill(list: readonly ArrangeNode[], a0: number, a: number, from: number, cell: number, pad: number, pos: Map<string, readonly [number, number]>): number {
  let i = 0;
  let row = 0;
  for (; i < list.length; row++) {
    const r = from + row * cell;
    const fit = Math.max(1, Math.floor((a * r - pad) / cell));
    const here = Math.min(fit, list.length - i);
    const start = a0 + a / 2 - ((here - 1) * cell) / (2 * r);
    for (let j = 0; j < here; j++, i++) {
      const th = start + (j * cell) / r;
      pos.set(list[i]!.id, [r * Math.cos(th), r * Math.sin(th)]);
    }
  }
  return row;
}

/**
 * Wheel: a slice per group (as wide as its share of the pages), a ring per page type, sources on the rim. Every ring
 * is as thick as its fullest slice needs, so the rings are true circles and a type reads round the whole wheel.
 */
export function wheel(input: ArrangeInput): ArrangeResult {
  const pos = new Map<string, readonly [number, number]>();
  const guides: Guide[] = [];
  const groups = grouped(input.nodes, input.groupOrder);
  if (!groups.length) return { pos, guides };
  const cell = cellOf(input.nodes, 4);
  const types = typesIn(input.nodes, input.typeOrder);
  const total = input.nodes.length;
  // the top is kept free for the rings' names; no slice is thinner than a readable sliver
  const open = 0.42;
  const around = 2 * Math.PI - open;
  const minA = Math.min(0.16, around / groups.length);
  const spare = around - minA * groups.length;
  const widths = groups.map((g) => minA + (spare * g.nodes.length) / Math.max(1, total));
  const pad = 1.4 * cell;
  // rows a slice of angle `a` needs for `n` pages starting at radius `rho`
  const rowsFor = (n: number, a: number, rho: number) => {
    let rows = 0;
    for (let left = n; left > 0; rows++) left -= Math.max(1, Math.floor((a * (rho + rows * cell) - pad) / cell));
    return rows;
  };
  let rho = Math.max(7 * cell, (groups.length * 3 * cell) / around);
  const bands: { type: string; from: number; rows: number }[] = [];
  for (const t of types) {
    const rows = Math.max(...groups.map((g, i) => rowsFor(g.nodes.filter((n) => n.type === t).length, widths[i]!, rho)));
    if (!rows) continue;
    bands.push({ type: t, from: rho, rows });
    rho += rows * cell + 1.6 * cell;
  }
  const rim = rho - 1.6 * cell;
  let a0 = -Math.PI / 2 + open / 2;
  groups.forEach((g, gi) => {
    const a = widths[gi]!;
    for (const b of bands) sliceFill(g.nodes.filter((n) => n.type === b.type), a0, a, b.from, cell, pad, pos);
    const mid = a0 + a / 2;
    const lx = (rim + 2.2 * cell) * Math.cos(mid);
    const ly = (rim + 2.2 * cell) * Math.sin(mid);
    guides.push({
      kind: "label", x: lx, y: ly, text: g.group, sub: String(g.nodes.length), size: "axis", color: input.groupColor(g.group),
      align: Math.abs(Math.cos(mid)) < 0.25 ? "center" : Math.cos(mid) > 0 ? "left" : "right",
      baseline: Math.abs(Math.cos(mid)) < 0.25 ? (Math.sin(mid) > 0 ? "top" : "bottom") : "middle",
    });
    // a spoke between two slices
    const edge = a0 + a;
    if (gi < groups.length - 1) guides.push({ kind: "line", x0: bands[0]!.from * 0.92 * Math.cos(edge), y0: bands[0]!.from * 0.92 * Math.sin(edge), x1: rim * Math.cos(edge), y1: rim * Math.sin(edge) });
    a0 += a;
  });
  for (const b of bands) {
    guides.push({ kind: "ring", x: 0, y: 0, r: b.from - 0.8 * cell });
    guides.push({ kind: "label", x: 0, y: -(b.from + ((b.rows - 1) * cell) / 2), text: input.typeLabel(b.type), align: "center", size: "small", baseline: "middle" });
  }
  guides.push({ kind: "ring", x: 0, y: 0, r: rim + 0.2 * cell });
  return { pos, guides };
}

/** Rings round a centre, clockwise from the top: each ring holds as many pages as its circumference takes, then the next starts. */
function ringFill(list: readonly ArrangeNode[], from: number, cell: number): { at: Map<string, [number, number]>; to: number } {
  const at = new Map<string, [number, number]>();
  let r = from;
  for (let i = 0; i < list.length; r += cell * 1.15) {
    const here = Math.min(Math.max(1, Math.floor((2 * Math.PI * r) / cell)), list.length - i);
    for (let j = 0; j < here; j++, i++) {
      const th = -Math.PI / 2 + (2 * Math.PI * j) / here;
      at.set(list[i]!.id, [r * Math.cos(th), r * Math.sin(th)]);
    }
  }
  return { at, to: Math.max(from, r - cell * 1.15) };
}

/**
 * Orbit: one page in the middle (the selected one, else the most linked), the pages it links to on the first ring,
 * the pages those link to on the second, and the rest of the library as a rim of theme slices far out. Each ring is
 * ordered by theme, so the colours gather; a second-ring page stands near the first-ring page that leads to it, and
 * only the links that lead outwards from the centre stay strong.
 */
export function orbit(input: ArrangeInput): ArrangeResult {
  const pos = new Map<string, readonly [number, number]>();
  const guides: Guide[] = [];
  if (!input.nodes.length) return { pos, guides };
  const byId = new Map(input.nodes.map((n) => [n.id, n] as const));
  const links = (n: ArrangeNode) => input.neighbors(n.id).reduce((k, j) => k + (byId.has(j) ? 1 : 0), 0);
  const centre = (input.centre && byId.get(input.centre)) || [...input.nodes].sort((a, b) => links(b) - links(a) || byScore(a, b))[0]!;
  const cell = cellOf(input.nodes, 6);
  const rank = new Map(input.groupOrder.map((g, i) => [g, i] as const));
  const byGroup = (a: ArrangeNode, b: ArrangeNode) => (rank.get(a.group) ?? 1e6) - (rank.get(b.group) ?? 1e6) || a.group.localeCompare(b.group) || byScore(a, b);
  const hop = new Map<string, number>([[centre.id, 0]]);
  const lead = new Map<string, string>();
  let frontier = [centre.id];
  for (let k = 1; k <= 2; k++) {
    const next: string[] = [];
    for (const id of frontier)
      for (const j of input.neighbors(id)) {
        if (hop.has(j) || !byId.has(j)) continue;
        hop.set(j, k);
        lead.set(j, id);
        next.push(j);
      }
    frontier = next;
  }
  const at = (k: number) => input.nodes.filter((n) => hop.get(n.id) === k);
  pos.set(centre.id, [0, 0]);
  const first = at(1).sort(byGroup);
  // near enough to read as "its links", wide enough that they fill two rings at most
  const r1 = ringFill(first, Math.max(5 * cell, (first.length * cell) / (4 * Math.PI)), cell);
  for (const [id, p] of r1.at) pos.set(id, p);
  // clockwise from the top, as the rings are filled
  const angle = (id: string) => {
    const p = pos.get(id);
    return p ? (Math.atan2(p[1], p[0]) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI) : 0;
  };
  // by the angle of the page that leads here, so the links run outwards instead of across
  const second = at(2).sort((a, b) => angle(lead.get(a.id)!) - angle(lead.get(b.id)!) || byGroup(a, b));
  const from2 = (first.length ? r1.to : 3 * cell) + 4 * cell;
  const r2 = ringFill(second, from2, cell);
  for (const [id, p] of r2.at) pos.set(id, p);
  // the rest of the library: a rim of slices, one per theme, as wide as its share
  const rest = grouped(input.nodes.filter((n) => !hop.has(n.id)), input.groupOrder);
  const restCount = rest.reduce((k, g) => k + g.nodes.length, 0);
  const from3 = (second.length ? r2.to : from2) + 7 * cell;
  let rim = from3;
  if (restCount) {
    const minA = Math.min(0.1, (2 * Math.PI) / rest.length);
    const spare = 2 * Math.PI - minA * rest.length;
    let a0 = -Math.PI / 2;
    for (const g of rest) {
      const a = minA + (spare * g.nodes.length) / restCount;
      const rows = sliceFill(g.nodes, a0, a, from3, cell, 1.2 * cell, pos);
      rim = Math.max(rim, from3 + (rows - 1) * cell);
      a0 += a;
    }
  }
  if (first.length) {
    guides.push({ kind: "ring", x: 0, y: 0, r: r1.to + 2 * cell });
    guides.push({ kind: "label", x: 0, y: -(r1.to + 2 * cell) - 4, text: `${first.length} linked`, align: "center", size: "small", baseline: "bottom" });
  }
  if (second.length) {
    guides.push({ kind: "ring", x: 0, y: 0, r: r2.to + 3 * cell });
    guides.push({ kind: "label", x: 0, y: -(r2.to + 3 * cell) - 4, text: `${second.length} two links away`, align: "center", size: "small", baseline: "bottom" });
  }
  if (restCount) guides.push({ kind: "label", x: 0, y: -(rim + 1.6 * cell), text: `${restCount} farther`, align: "center", size: "small", baseline: "bottom" });
  const edge = (a: string, b: string) => (a === centre.id || b === centre.id ? 1.4 : lead.get(a) === b || lead.get(b) === a ? 0.7 : 0.05);
  return { pos, guides, edge };
}

/** The places and guides of an arrangement; `web` has none (the force layout places the pages). */
export function arrange(mode: Arrange, input: ArrangeInput): ArrangeResult | null {
  switch (mode) {
    case "islands":
      return islands(input);
    case "hubs":
      return hubs(input);
    case "shelves":
      return shelves(input);
    case "timeline":
      return timeline(input);
    case "spiral":
      return spiral(input);
    case "wheel":
      return wheel(input);
    case "orbit":
      return orbit(input);
    default:
      return null;
  }
}
