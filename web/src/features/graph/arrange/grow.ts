import { create } from "zustand";

/**
 * The replay ("Watch it grow"): the drawn pages appear in the order they happened, from the first to the last, in
 * whatever arrangement is on screen. The canvas runs the clock and hides the pages that have not happened yet
 * (GraphCanvas); this store holds what the bar shows (./GrowBar) and the three commands: start, pause and stop.
 * When the drawn pages change under a replay (a filter), it stays at the same point in time.
 */
export interface GrowState {
  on: boolean;
  playing: boolean;
  /** the replay reached the last page */
  done: boolean;
  /** pages on screen so far, of `total` */
  shown: number;
  total: number;
  /** the moment the replay is at, in words ("March 2023"); empty before the first page */
  moment: string;
  /** bumped to start again from the first page */
  run: number;
  start: () => void;
  /** pause or go on; from the end, start again */
  toggle: () => void;
  stop: () => void;
  /** the canvas says where the replay is */
  report: (at: { shown: number; total: number; moment: string; done?: boolean }) => void;
}

export const useGrow = create<GrowState>((set, get) => ({
  on: false,
  playing: false,
  done: false,
  shown: 0,
  total: 0,
  moment: "",
  run: 0,
  start: () => set((s) => ({ on: true, playing: true, done: false, shown: 0, moment: "", run: s.run + 1 })),
  toggle: () => {
    const s = get();
    if (!s.on) return;
    if (s.done) s.start();
    else set({ playing: !s.playing });
  },
  stop: () => set({ on: false, playing: false, done: false, shown: 0, total: 0, moment: "" }),
  report: ({ shown, total, moment, done }) => set(done ? { shown, total, moment, done: true, playing: false } : { shown, total, moment }),
}));

export interface GrowOrder {
  /** page id -> its turn: 0 for the first page; every page without a date shares the last turn, `dated` */
  rank: Map<string, number>;
  /** when the page of each turn happened (epoch ms), in order */
  times: number[];
  /** when each turn came on screen in this replay (performance.now), for the pop a new page arrives with */
  bornAt: number[];
  /** how many pages carry a date */
  dated: number;
  total: number;
}

/** The order the pages appear in: by date, same-day pages in the given order, the pages without a date last and together. */
export function growOrder(ids: readonly string[], whens: ReadonlyMap<string, number>): GrowOrder {
  const dated = ids
    .map((id, i) => ({ id, i, t: whens.get(id) }))
    .filter((p): p is { id: string; i: number; t: number } => p.t != null)
    .sort((a, b) => a.t - b.t || a.i - b.i);
  const rank = new Map<string, number>();
  dated.forEach((p, k) => rank.set(p.id, k));
  for (const id of ids) if (!rank.has(id)) rank.set(id, dated.length);
  return { rank, times: dated.map((p) => p.t), bornAt: [], dated: dated.length, total: ids.length };
}

/** With reduced motion the pages arrive in this many jumps, without the pop. */
export const GROW_STEPS = 10;
export const calmMotion = (): boolean => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** How long the whole replay takes (ms): long enough to follow, short enough to watch to the end. */
export const growDuration = (dated: number): number => Math.max(6000, Math.min(16000, dated * 18));

/**
 * How many pages are on screen `elapsed` ms into the replay: the dated pages at an even pace (a busy month takes as
 * long as it has pages), and everything, the pages without a date too, once the time is up. `steps` (reduced motion)
 * shows them in that many jumps instead of one by one.
 */
export function growShown(order: GrowOrder, elapsed: number, steps = 0): number {
  const all = growDuration(order.dated);
  if (elapsed >= all || !order.dated) return order.total;
  let part = Math.max(0, elapsed) / all;
  if (steps > 0) part = Math.floor(part * steps) / steps;
  return Math.min(order.dated, Math.floor(part * order.dated) + (steps > 0 ? 0 : 1));
}

/**
 * Where a replay stands after the drawn pages changed under it (a filter, a page type switched off): at the same
 * point in time, and a finished one stays finished, so the pages never vanish because of a filter. `span` is how
 * long the replay was before the change.
 */
export function growCarry(order: GrowOrder, was: { elapsed: number; span: number; done: boolean }, steps = 0): { elapsed: number; shown: number } {
  const elapsed = was.span ? (was.elapsed * growDuration(order.dated)) / was.span : was.elapsed;
  return { elapsed, shown: was.done ? order.total : growShown(order, elapsed, steps) };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const DAY = 86_400_000;

/** The moment in words: the month and year, or the day when the whole library spans less than four months. */
export function growMoment(t: number, first: number, last: number): string {
  const d = new Date(t);
  const month = `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return last - first < 120 * DAY ? `${d.getUTCDate()} ${month}` : month;
}

/** Where the replay stands for the bar: the pages shown, and the moment of the latest dated one. */
export function growAt(order: GrowOrder, shown: number): { shown: number; total: number; moment: string } {
  const k = Math.min(shown, order.dated);
  const moment = k > 0 ? growMoment(order.times[k - 1]!, order.times[0]!, order.times[order.dated - 1]!) : "";
  return { shown, total: order.total, moment };
}
