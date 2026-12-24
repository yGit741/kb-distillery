import { describe, expect, it } from "vitest";
import { dragHolds, type Hold, type Holdable } from "./holds";

const page = (x: number, y: number, pin?: [number, number]): Holdable => ({ x, y, fx: pin?.[0], fy: pin?.[1] });
/** What force-graph does around our handlers: it pins the dragged page, and on drop clears only a pin it set itself. */
const drag = (h: ReturnType<typeof dragHolds<Holdable>>, nodes: Holdable[], n: Holdable, to: [number, number]) => {
  const before = { fx: n.fx, fy: n.fy };
  const move = ([x, y]: [number, number]) => {
    n.fx = n.x = x;
    n.fy = n.y = y;
    h.step(nodes, n);
  };
  move(to);
  return {
    move,
    drop: () => {
      if (before.fx === undefined) n.fx = undefined;
      if (before.fy === undefined) n.fy = undefined;
      h.end(n);
    },
  };
};
const setup = (...nodes: Holdable[]) => {
  const held: { current: Hold<Holdable>[] } = { current: [] };
  return { nodes, h: dragHolds(held) };
};

describe("holding the other pages during a drag", () => {
  it("holds every other page, and frees them once the engine stops", () => {
    const [a, b] = [page(0, 0), page(10, 10)];
    const { nodes, h } = setup(a, b);
    drag(h, nodes, a, [5, 5]).drop();
    expect([b.fx, b.fy]).toEqual([10, 10]);
    h.engineStop();
    expect([a.fx, b.fx]).toEqual([undefined, undefined]);
  });

  it("a page dragged right after another one is not left pinned", () => {
    const [a, b] = [page(0, 0), page(10, 10)];
    const { nodes, h } = setup(a, b);
    drag(h, nodes, a, [5, 5]).drop(); // b is held now, and the engine has not stopped yet
    drag(h, nodes, b, [20, 20]).drop();
    h.engineStop();
    expect([a.fx, a.fy, b.fx, b.fy]).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("an engine stop while the pointer is still down keeps the other pages held", () => {
    const [a, b] = [page(0, 0), page(10, 10)];
    const { nodes, h } = setup(a, b);
    const d = drag(h, nodes, a, [5, 5]);
    h.engineStop();
    d.move([6, 6]);
    expect(b.fx).toBe(10);
    d.drop();
    h.engineStop();
    expect(b.fx).toBeUndefined();
  });

  it("never clears a pin someone else set", () => {
    const [a, ring] = [page(0, 0), page(30, 0, [30, 0])];
    const { nodes, h } = setup(a, ring);
    drag(h, nodes, a, [5, 5]).drop();
    drag(h, nodes, ring, [31, 0]).drop();
    h.engineStop();
    expect(ring.fx).toBe(31);
  });
});
