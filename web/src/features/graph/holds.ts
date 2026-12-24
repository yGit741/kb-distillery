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
 * stop releases them, but not while the pointer is down: the next move would set them drifting, and a page released
 * between its press and its first move would stay pinned (force-graph takes the pin it had at the press for its own).
 */
export function dragHolds<N extends Holdable>(held: { current: Hold<N>[] }) {
  let dragging = false;
  /** the dragged page was itself held by us */
  let wasHeld = false;
  let pressed = false;
  /** the engine stopped while the pointer was down */
  let due = false;
  return {
    press(): void {
      pressed = true;
    },
    /** The pointer is up. After a drag the engine runs on, and its next stop releases; after a mere press we do. */
    lift(): void {
      pressed = false;
      if (due && !dragging) release(held);
      due = false;
    },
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
      // force-graph has cleared its own pin by now, and left a pin that was there when the drag began. Unless that one
      // is someone else's, the page is held where it was dropped until the engine stops: a layout still warm from a
      // click or a data change would pull it straight back
      const ours = wasHeld || dragged.fx == null;
      dragging = wasHeld = false;
      if (!ours || dragged.x == null || dragged.y == null) return;
      dragged.fx = dragged.x;
      dragged.fy = dragged.y;
      held.current.push({ n: dragged, x: dragged.x, y: dragged.y });
    },
    engineStop(): void {
      if (pressed || dragging) due = true;
      else release(held);
    },
  };
}
