import { describe, expect, it } from "vitest";
import { adoptPin, pinAt, releasePins, type Pinnable, type Pins } from "./pins";

const pages = (): Pinnable[] => [
  { id: "topic-a", x: 1, y: 2 },
  { id: "paper-1", x: 3, y: 4 },
  { id: "paper-2", x: 5, y: 6 },
];

/** Every page pinned by an arrangement, then glided to its place. */
function arranged(): { nodes: Pinnable[]; pins: Pins } {
  const nodes = pages();
  const pins: Pins = new Map();
  for (const n of nodes) pinAt(pins, n, n.x!, n.y!);
  nodes.forEach((n, i) => pinAt(pins, n, 100 + i, 200 + i));
  return { nodes, pins };
}

describe("an arrangement's pins", () => {
  it("holds a page where the arrangement puts it and follows it through the glide", () => {
    const { nodes, pins } = arranged();
    expect(nodes.map((n) => [n.x, n.y, n.fx, n.fy])).toEqual([
      [100, 200, 100, 200],
      [101, 201, 101, 201],
      [102, 202, 102, 202],
    ]);
    expect(pins.size).toBe(3);
  });

  it("frees every page on leaving for the web", () => {
    const { nodes, pins } = arranged();
    releasePins(pins, nodes);
    expect(nodes.every((n) => n.fx === undefined && n.fy === undefined)).toBe(true);
    expect(pins.size).toBe(0);
  });

  it("keeps the theme ring's pins: back on the web the topics stay where the ring put them", () => {
    const { nodes, pins } = arranged();
    // the ring is computed before the arrangement lets go, in the same render
    nodes[0]!.fx = -300;
    nodes[0]!.fy = 0;
    releasePins(pins, nodes);
    expect([nodes[0]!.fx, nodes[0]!.fy]).toEqual([-300, 0]);
    expect(nodes.slice(1).every((n) => n.fx === undefined && n.fy === undefined)).toBe(true);
  });

  it("keeps the pins of a view that takes over (the meaning map, the citation rim)", () => {
    const { nodes, pins } = arranged();
    nodes.forEach((n, i) => {
      n.fx = n.x = 10 * (i + 1);
      n.fy = n.y = -10 * (i + 1);
    });
    releasePins(pins, nodes);
    expect(nodes.map((n) => [n.fx, n.fy])).toEqual([
      [10, -10],
      [20, -20],
      [30, -30],
    ]);
  });

  it("takes a dragged page's new place for its own, so the page is freed with the rest", () => {
    const { nodes, pins } = arranged();
    nodes[1]!.fx = nodes[1]!.x = 640;
    nodes[1]!.fy = nodes[1]!.y = 480;
    adoptPin(pins, nodes[1]!);
    // a page that is not the arrangement's, or has no pin, is left alone
    adoptPin(pins, { id: "pile", fx: 1, fy: 1 });
    adoptPin(pins, { id: "paper-2" });
    expect(pins.size).toBe(3);
    releasePins(pins, nodes);
    expect(nodes.every((n) => n.fx === undefined && n.fy === undefined)).toBe(true);
  });

  it("leaves a page that is no longer drawn alone", () => {
    const { nodes, pins } = arranged();
    releasePins(pins, nodes.slice(0, 1));
    expect(nodes[0]!.fx).toBeUndefined();
    expect(nodes[1]!.fx).toBe(101);
    expect(pins.size).toBe(0);
  });
});
