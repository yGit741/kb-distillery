import { buildNeighborMap } from "../graphData";
import { node } from "../fixtures";
import type { GNode } from "../types";
import { libraryHasDates, pageWhens, sourceClock } from "./when";

const paper = (id: string, o: Partial<GNode> = {}): GNode => node(id, { type: "paper", layer: "source", ...o });
const byId = (nodes: readonly GNode[]) => new Map(nodes.map((n) => [n.id, n] as const));
const day = (text: string) => Date.parse(text);

describe("sourceClock", () => {
  it("reads the day a source was reviewed when at least a third of the sources carry one", () => {
    const sources = [paper("a", { year: 2019, properties: { review_date: "2025-03-02" } }), paper("b", { year: 2020, properties: { review_date: "2025-04-01" } }), paper("c", { year: 2021 })];
    const clock = sourceClock(sources);
    expect(clock(sources[0]!)).toBe(day("2025-03-02"));
    // one clock for the library: a source without that kind of day has no date, its year is not mixed in
    expect(clock(sources[2]!)).toBeNull();
  });

  it("falls back to the next kind of day, and to the year at mid-year when no day is common enough", () => {
    const added = [paper("a", { added: "2024-05-01" }), paper("b", { added: "2024-06-01" })];
    expect(sourceClock(added)(added[1]!)).toBe(day("2024-06-01"));
    const rare = [paper("a", { year: 2019, properties: { review_date: "2025-03-02" } }), paper("b", { year: 2020 }), paper("c", { year: 2021 }), paper("d", { year: 2022 })];
    expect(sourceClock(rare)(rare[0]!)).toBe(Date.UTC(2019, 6, 1));
    expect(sourceClock(rare)(paper("e"))).toBeNull();
  });
});

describe("pageWhens", () => {
  const nodes = [
    paper("early", { properties: { review_date: "2024-01-10" } }),
    paper("late", { properties: { review_date: "2025-01-10" } }),
    paper("undated"),
    node("idea-both", { type: "idea" }),
    node("idea-late", { type: "idea" }),
    node("idea-alone", { type: "idea" }),
  ];
  const near = buildNeighborMap([
    { source: "early", target: "idea-both" },
    { source: "late", target: "idea-both" },
    { source: "late", target: "idea-late" },
    { source: "undated", target: "idea-alone" },
  ]);

  it("dates a source by the library's clock and any other page by the earliest source it links to", () => {
    const when = pageWhens(nodes, byId(nodes), near);
    expect(when.get("early")).toBe(day("2024-01-10"));
    expect(when.get("idea-both")).toBe(day("2024-01-10"));
    expect(when.get("idea-late")).toBe(day("2025-01-10"));
  });

  it("leaves a page with no dated source, and an undated source, without a date", () => {
    const when = pageWhens(nodes, byId(nodes), near);
    expect(when.has("undated")).toBe(false);
    expect(when.has("idea-alone")).toBe(false);
  });

  it("dates the drawn pages only, but from every source of the library", () => {
    const drawn = nodes.filter((n) => n.type === "idea");
    const when = pageWhens(drawn, byId(nodes), near);
    expect([...when.keys()].sort()).toEqual(["idea-both", "idea-late"]);
  });
});

describe("libraryHasDates", () => {
  it("wants a third of the sources dated, over more than a day", () => {
    const dated = Array.from({ length: 6 }, (_, i) => paper(`p${i}`, i < 3 ? { properties: { review_date: `2025-0${i + 1}-01` } } : {}));
    expect(libraryHasDates(dated)).toBe(true);
    expect(libraryHasDates(dated.map((n) => ({ ...n, properties: {} })))).toBe(false);
    expect(libraryHasDates(dated.map((n) => ({ ...n, properties: { review_date: "2025-01-01" } })))).toBe(false);
    expect(libraryHasDates([node("idea-x", { type: "idea" })])).toBe(false);
  });

  it("takes the years when the sources carry no day", () => {
    expect(libraryHasDates([paper("a", { year: 2019 }), paper("b", { year: 2020 }), paper("c", { year: 2021 })])).toBe(true);
  });
});
