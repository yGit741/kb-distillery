/** Pages held in place (fx/fy) for a while: by a data change, or by the drag of another page. */
export interface Holdable {
  x?: number;
  y?: number;
  fx?: number | null;
  fy?: number | null;
}
export interface Hold<N extends Holdable> {
  n: N;
  x: number;
  y: number;
}

/** Drop our holds, but never a pin someone else set since (the anchored layout pins topics on its ring). */
export function release<N extends Holdable>(held: { current: Hold<N>[] }): void {
  for (const h of held.current) if (h.n.fx === h.x && h.n.fy === h.y) h.n.fx = h.n.fy = undefined;
  held.current = [];
}

/**
 * A page drag moves that page only. `step` (every drag event) holds the other pages on its first call; the engine's
 * stop releases them, but not while the pointer is still down: the next move would set them drifting.
 */
export function dragHolds<N extends Holdable>(held: { current: Hold<N>[] }) {
  let dragging = false;
  /** the dragged page was itself held by us */
  let wasHeld = false;
  return {
    step(nodes: N[], dragged: N): void {
      if (dragging) return;
      dragging = true;
      const others = held.current.filter((h) => h.n !== dragged);
      wasHeld = others.length < held.current.length;
      held.current = others;
      for (const m of nodes) {
        if (m === dragged || m.fx != null || m.x == null || m.y == null) continue;
        m.fx = m.x;
        m.fy = m.y;
        held.current.push({ n: m, x: m.x, y: m.y });
      }
    },
    end(dragged: N): void {
      // force-graph restores the pin the page had when the drag began; when that pin was our hold, it must go
      if (wasHeld) dragged.fx = dragged.fy = undefined;
      dragging = wasHeld = false;
    },
    engineStop(): void {
      if (!dragging) release(held);
    },
  };
}
