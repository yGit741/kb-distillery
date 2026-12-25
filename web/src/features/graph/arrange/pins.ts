/**
 * The pins of an arrangement. An arrangement holds every drawn page in place (fx/fy); so do other layouts (the theme
 * ring pins topics, the meaning map and the citation rim pin pages), and they may take over in the very render the
 * arrangement is left in. So the arrangement remembers the place it last gave each page and, on leaving, frees only
 * the pins that are still its own (as `release` in ../holds does for a held page).
 */
export interface Pinnable {
  id: string;
  x?: number;
  y?: number;
  fx?: number | null;
  fy?: number | null;
}

/** page id -> the place the arrangement last pinned it at */
export type Pins = Map<string, [number, number]>;

/** Hold `n` at (x, y), as the arrangement's own pin. */
export function pinAt(pins: Pins, n: Pinnable, x: number, y: number): void {
  n.x = n.fx = x;
  n.y = n.fy = y;
  const p = pins.get(n.id);
  if (p) {
    p[0] = x;
    p[1] = y;
  } else pins.set(n.id, [x, y]);
}

/** A page the reader dragged inside an arrangement stays where it was dropped: that place is the arrangement's now. */
export function adoptPin(pins: Pins, n: Pinnable): void {
  const p = pins.get(n.id);
  if (!p || n.fx == null || n.fy == null) return;
  p[0] = n.fx;
  p[1] = n.fy;
}

/** Leaving the arrangement: its pages go back to the force layout, except where another layout has pinned one since. */
export function releasePins(pins: Pins, nodes: readonly Pinnable[]): void {
  if (pins.size)
    for (const n of nodes) {
      const p = pins.get(n.id);
      if (p && n.fx === p[0] && n.fy === p[1]) n.fx = n.fy = undefined;
    }
  pins.clear();
}
