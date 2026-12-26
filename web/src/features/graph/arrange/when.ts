import type { NeighborMap } from "../graphData";
import type { GNode } from "../types";

const parse = (v: unknown): number | null => {
  if (typeof v !== "string" || !v.trim()) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};

const prop = (n: GNode, key: string): unknown => (n as { properties?: Record<string, unknown> }).properties?.[key];

/** The ways a source can carry a day, the most telling first: the day it was reviewed, its own date, the day it was added. */
const DAYS: readonly ((n: GNode) => number | null)[] = [
  (n) => parse(prop(n, "review_date")),
  (n) => parse(prop(n, "date")),
  (n) => parse(prop(n, "published")),
  (n) => parse((n as { added?: unknown }).added),
];
const yearOf = (n: GNode): number | null => {
  const year = Number((n as { year?: unknown }).year);
  return Number.isFinite(year) && year > 1900 ? Date.UTC(year, 6, 1) : null;
};

/**
 * One clock for the whole library: the first kind of day that at least a third of the sources carry, else the year.
 * Mixing them would put a 2020 paper reviewed last month beside the papers of 2020, so a source without that kind of
 * day has no date here.
 */
export function sourceClock(sources: readonly GNode[]): (n: GNode) => number | null {
  for (const day of DAYS) {
    const have = sources.reduce((k, n) => k + (day(n) != null ? 1 : 0), 0);
    if (have && have >= sources.length / 3) return day;
  }
  return yearOf;
}

/**
 * When every page happened: a source by the library's clock, any other page by the earliest source it links to (the
 * day the idea first came up). A page with neither has no date.
 */
export function pageWhens(nodes: readonly GNode[], byId: ReadonlyMap<string, GNode>, neighbors: NeighborMap): Map<string, number> {
  const sources = [...byId.values()].filter((n) => n.layer === "source");
  const clock = sourceClock(sources);
  const own = new Map<string, number>();
  for (const n of sources) {
    const t = clock(n);
    if (t != null) own.set(n.id, t);
  }
  const out = new Map<string, number>();
  for (const n of nodes) {
    const mine = own.get(n.id);
    if (mine != null) {
      out.set(n.id, mine);
      continue;
    }
    if (n.layer === "source") continue;
    let first: number | null = null;
    for (const j of neighbors.get(n.id) ?? []) {
      const t = own.get(j);
      if (t != null && (first == null || t < first)) first = t;
    }
    if (first != null) out.set(n.id, first);
  }
  return out;
}

const DAY = 86_400_000;

/** Whether the library carries enough dates for a timeline to say something: a third of its sources, over more than a day. */
export function libraryHasDates(nodes: readonly GNode[]): boolean {
  const sources = nodes.filter((n) => n.layer === "source");
  const clock = sourceClock(sources);
  const days = sources.map(clock).filter((t): t is number => t != null);
  return days.length >= Math.max(3, sources.length / 3) && Math.max(...days) - Math.min(...days) > DAY;
}
