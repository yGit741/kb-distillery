import { liveEdgeStory, withStoryEdges } from "./storyEdges";
import type { GNode } from "./types";
import { storyById } from "./lab/views";

describe("liveEdgeStory", () => {
  it("names the edge view while its own types are drawn", () => {
    expect(liveEdgeStory("citations", new Set(["paper"]), storyById)).toBe("citations");
  });
  it("stays on while every type is drawn (null)", () => {
    expect(liveEdgeStory("citations", null, storyById)).toBe("citations");
  });
  it("is empty once other types are drawn (a left-over Citations id must not empty the Concepts view)", () => {
    expect(liveEdgeStory("citations", new Set(["topic", "idea"]), storyById)).toBe("");
    expect(liveEdgeStory("citations", undefined, storyById)).toBe("");
  });
  it("is empty without an edge story or for a view that draws no relation", () => {
    expect(liveEdgeStory("", new Set(["paper"]), storyById)).toBe("");
    expect(liveEdgeStory("map", new Set(["paper"]), storyById)).toBe("");
  });
});

describe("withStoryEdges", () => {
  const nodes = [{ id: "a" }, { id: "b" }, { id: "c" }] as GNode[];
  const relations = [
    { source: "a", target: "b", kind: "cites", origin: "computed", note: "" },
    { source: "b", target: "c", kind: "builds_on", origin: "stored", note: "" },
  ];
  it("draws a citation as cites, and any other relation as related with its own kind kept for the lit edge's words", () => {
    const out = withStoryEdges({ nodes, links: [], relations }, { edges: ["cites", "builds_on"] });
    expect(out.links).toEqual([
      { source: "a", target: "b", kind: "cites" },
      { source: "b", target: "c", kind: "related", rel: "builds_on" },
    ]);
  });
});

describe("the view Across knowledge bases (flag graph.all-kbs)", () => {
  const node = (id: string) => ({ id, inDegree: 0, outDegree: 0 }) as unknown as GNode;
  const model = {
    nodes: [node("thesis:double-descent"), node("productivity:learning-curves"), node("thesis:alone")],
    links: [{ source: "thesis:double-descent", target: "thesis:alone", kind: "wiki" as const }],
    relations: [
      { source: "thesis:double-descent", target: "productivity:learning-curves", kind: "near-kb", origin: "computed", note: "cosine 0.98", weight: 0.98 },
      { source: "thesis:double-descent", target: "thesis:alone", kind: "similar-to", origin: "computed", note: "", weight: 0.8 },
    ],
  };

  it("draws only the links between knowledge bases, and counts degrees by them", async () => {
    const { withFlag } = await import("@/flags/testing");
    const { storyOffered } = await import("./lab/views");
    const story = storyById("across-kbs")!;
    expect(withFlag("graph.all-kbs", true, () => storyOffered(story))).toBe(true);
    expect(withFlag("graph.all-kbs", false, () => storyOffered(story))).toBe(false);
    const drawn = withStoryEdges(model as never, story) as unknown as { links: { source: string; target: string; kind: string; rel?: string }[]; nodes: GNode[] };
    expect(drawn.links).toEqual([{ source: "thesis:double-descent", target: "productivity:learning-curves", kind: "related", rel: "near-kb" }]);
    expect(drawn.nodes.find((n) => n.id === "thesis:alone")).toMatchObject({ inDegree: 0, outDegree: 0 });
    expect(liveEdgeStory("across-kbs", new Set(["idea"]), storyById)).toBe("across-kbs");
  });
});

