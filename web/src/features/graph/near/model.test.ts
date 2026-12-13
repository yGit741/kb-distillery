import { node } from "../fixtures";
import type { GraphModel } from "../types";
import { bestSim, countAbove, DEFAULT_THRESHOLD, foreignId, NEAR_TYPE, nearScene, percent, type NearFile, type NearView } from "./model";

const model: GraphModel = {
  nodes: [node("radar"), node("lidar"), node("alone")],
  links: [{ source: "radar", target: "lidar", kind: "wikilink" }],
  conceptLinks: [],
};

const hit = (kb: string, slug: string, sim: number) => ({ kb, slug, title: slug.replace(/-/g, " "), type: "concept", sim });

const home: NearFile = {
  kb: "me",
  k: 10,
  floor: 0.65,
  kbs: { you: { name: "Your KB", owner: "dana" }, them: { name: "Their KB" } },
  pages: {
    radar: [hit("you", "radar-basics", 0.9), hit("them", "radar-faq", 0.8), hit("you", "antennas", 0.7), hit("you", "waves", 0.68), hit("you", "noise", 0.66)],
    lidar: [hit("you", "lidar-notes", 0.86), hit("you", "radar-basics", 0.7)],
  },
};

const yours: NearFile = {
  kb: "you",
  k: 10,
  floor: 0.65,
  kbs: { me: { name: "Mine" }, them: { name: "Their KB" } },
  pages: { "radar-basics": [hit("me", "radar", 0.9), hit("them", "radar-faq", 0.88), hit("me", "lidar", 0.7), hit("them", "doppler", 0.69)] },
};

const view = (o: Partial<NearView> = {}): NearView => ({ threshold: DEFAULT_THRESHOLD, global: false, seeds: [], expanded: [], ...o });
const none = new Map<string, NearFile>();
const ids = (s: ReturnType<typeof nearScene>) => s.model.nodes.filter((n) => n.type === NEAR_TYPE).map((n) => n.id).sort();
/** the similarity links, each as `a~b:sim` with the two ends in order (a link has no direction) */
const sims = (s: ReturnType<typeof nearScene>) =>
  s.model.links.filter((l) => l.rel === "near").map((l) => `${[l.source, l.target].sort().join("~")}:${l.sim}`).sort();

describe("nearScene", () => {
  it("adds nothing until neighbours are asked for", () => {
    const s = nearScene(model, home, none, view());
    expect(ids(s)).toEqual([]);
    expect(s.links).toBe(0);
    expect(s.model.nodes.map((n) => n.id)).toEqual(["radar", "lidar", "alone"]);
    expect(s.model.links).toHaveLength(1);
  });

  it("a page's neighbours: the hits above the threshold, and at least its best three", () => {
    const s = nearScene(model, home, none, view({ seeds: ["radar"] }));
    expect(ids(s)).toEqual(["them:radar-faq", "you:antennas", "you:radar-basics"]);
    expect(sims(s)).toEqual(["radar~them:radar-faq:0.8", "radar~you:antennas:0.7", "radar~you:radar-basics:0.9"]);
    // a strict threshold still shows the best three of a page that was opened by hand
    expect(ids(nearScene(model, home, none, view({ seeds: ["radar"], threshold: 0.95 })))).toHaveLength(3);
    // a loose one shows them all
    expect(ids(nearScene(model, home, none, view({ seeds: ["radar"], threshold: 0.65 })))).toHaveLength(5);
  });

  it("draws neighbour pages as one type, in their knowledge base's region", () => {
    const s = nearScene(model, home, none, view({ seeds: ["radar"] }), "My KB");
    const n = s.model.nodes.find((x) => x.id === "you:radar-basics")!;
    expect(n).toMatchObject({ slug: "radar-basics", kb: "you", type: NEAR_TYPE, title: "radar basics", areas: ["Your KB"] });
    expect(s.model.nodes.find((x) => x.id === "radar")!.kb).toBe("me");
    expect(s.model.kbs).toEqual([
      { id: "me", name: "My KB", active: true },
      { id: "you", name: "Your KB", active: false },
      { id: "them", name: "Their KB", active: false },
    ]);
    expect(s.kbs).toEqual([
      { id: "you", name: "Your KB", owner: "dana", count: 2 },
      { id: "them", name: "Their KB", owner: "", count: 1 },
    ]);
    expect(s.foreign.get("them:radar-faq")).toEqual({ kb: "them", slug: "radar-faq", title: "radar faq", type: "concept" });
  });

  it("the global view: every page's hits above the threshold, and nothing below it", () => {
    const s = nearScene(model, home, none, view({ global: true, threshold: 0.85 }));
    expect(ids(s)).toEqual(["you:lidar-notes", "you:radar-basics"]);
    expect(sims(s)).toEqual(["lidar~you:lidar-notes:0.86", "radar~you:radar-basics:0.9"]);
    expect(ids(nearScene(model, home, none, view({ global: true, threshold: 0.95 })))).toEqual([]);
    // one node for a page two of mine are close to
    const loose = nearScene(model, home, none, view({ global: true, threshold: 0.7 }));
    expect(ids(loose).filter((id) => id === "you:radar-basics")).toHaveLength(1);
    expect(sims(loose)).toContain("lidar~you:radar-basics:0.7");
  });

  it("opening up a neighbour page brings its own neighbours, back into this knowledge base too", () => {
    const expanded = [{ kb: "you", slug: "radar-basics", title: "radar basics", type: "concept" }];
    const waiting = nearScene(model, home, none, view({ seeds: ["radar"], expanded }));
    expect(ids(waiting)).toEqual(ids(nearScene(model, home, none, view({ seeds: ["radar"] })))); // its file is not here yet

    const s = nearScene(model, home, new Map([["you", yours]]), view({ seeds: ["radar"], expanded }));
    expect(ids(s)).toEqual(["them:radar-faq", "you:antennas", "you:radar-basics"]);
    expect(sims(s)).toContain("them:radar-faq~you:radar-basics:0.88"); // neighbour to neighbour
    expect(sims(s)).toContain("lidar~you:radar-basics:0.7"); // third best: kept, lands on my own page
    expect(sims(s).filter((l) => l.startsWith("radar~you:radar-basics"))).toEqual(["radar~you:radar-basics:0.9"]); // one link per pair
    expect(ids(s)).not.toContain("them:doppler"); // fourth, below the threshold
    expect(s.model.nodes.filter((n) => n.id === "radar")).toHaveLength(1);
  });

  it("keeps the same own nodes between scenes, so the canvas does not restart", () => {
    const a = nearScene(model, home, none, view({ seeds: ["radar"] }));
    const b = nearScene(model, home, none, view({ global: true }));
    expect(a.model.nodes[0]).toBe(b.model.nodes[0]);
  });
});

describe("the slider's numbers", () => {
  it("counts the pages a threshold brings, each once", () => {
    expect(countAbove(home, 0.85)).toBe(2);
    expect(countAbove(home, 0.7)).toBe(4);
    expect(countAbove(home, 0.99)).toBe(0);
  });
  it("knows the best similarity and prints a percent", () => {
    expect(bestSim(home)).toBe(0.9);
    expect(bestSim({ ...home, pages: {} })).toBe(0);
    expect(percent(0.846)).toBe("85%");
    expect(foreignId("you", "maps")).toBe("you:maps");
  });
});
