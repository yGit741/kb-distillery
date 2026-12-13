import { linkStrength, NEAR_LINK_STRENGTH } from "./ForceGraph";
import type { SimLink } from "./types";

describe("linkStrength", () => {
  const links: SimLink[] = [
    { source: "a", target: "b", kind: "wikilink" },
    { source: "a", target: "c", kind: "wikilink" },
    { source: "a", target: "you:x", kind: "related", rel: "near", sim: 0.8 },
    { source: "b", target: "you:x", kind: "related", rel: "near", sim: 0.7 },
  ];
  it("a neighbour link barely pulls", () => {
    expect(linkStrength(links[2]!, 2, links)).toBe(NEAR_LINK_STRENGTH);
  });
  it("the other links pull as they do without neighbours (d3's default, neighbour links not counted)", () => {
    expect(linkStrength(links[0]!, 0, links)).toBe(1); // b has one real link
    expect(linkStrength(links[1]!, 1, links)).toBe(1);
    const more: SimLink[] = [...links, { source: "b", target: "c", kind: "wikilink" }];
    expect(linkStrength(more[0]!, 0, more)).toBe(1 / 2);
  });
});
