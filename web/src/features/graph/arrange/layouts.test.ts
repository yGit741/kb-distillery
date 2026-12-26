import {
  arrange,
  ARRANGE_DATED,
  ARRANGE_IDS,
  ARRANGE_OPTIONS,
  arrangeKey,
  arrangeOfKey,
  cellOf,
  grouped,
  hubs,
  isArrange,
  islands,
  NO_HUB,
  orbit,
  packSlots,
  shelves,
  spiral,
  sunflower,
  timeline,
  timeTicks,
  wheel,
  type Arrange,
  type ArrangeInput,
  type ArrangeNode,
  type Guide,
} from "./layouts";

const DAY = 86_400_000;
const GROUPS = ["Language models", "Vision", "Reasoning", "Other areas"] as const;
const TYPES = ["paper", "idea", "question"] as const;

/** A library of `n` pages: half in the first theme, three types, every sixth page without a date. */
function library(n = 240): ArrangeNode[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    type: TYPES[i % 7 < 4 ? 0 : i % 7 < 6 ? 1 : 2]!,
    r: 4 + (i % 5),
    group: GROUPS[i % 10 < 5 ? 0 : i % 10 < 8 ? 1 : i % 10 < 9 ? 2 : 3]!,
    score: n - i,
    when: i % 6 === 5 ? null : Date.UTC(2023, 0, 1) + i * 3 * DAY,
  }));
}

/** p0 links to p1..p12; each of those links to three pages further on. */
function links(): Map<string, string[]> {
  const m = new Map<string, string[]>();
  const add = (a: string, b: string) => {
    m.set(a, [...(m.get(a) ?? []), b]);
    m.set(b, [...(m.get(b) ?? []), a]);
  };
  for (let i = 1; i <= 12; i++) {
    add("p0", `p${i}`);
    for (let k = 0; k < 3; k++) add(`p${i}`, `p${20 + i * 3 + k}`);
  }
  return m;
}

const input = (nodes: readonly ArrangeNode[], over: Partial<ArrangeInput> = {}): ArrangeInput => {
  const near = links();
  return {
    nodes,
    groupOrder: GROUPS,
    groupColor: (g) => `colour of ${g}`,
    typeOrder: TYPES,
    typeLabel: (t) => `${t}s`,
    neighbors: (id) => near.get(id) ?? [],
    ...over,
  };
};

const labels = (guides: readonly Guide[]) => guides.filter((g): g is Extract<Guide, { kind: "label" }> => g.kind === "label");
const dist = (a: readonly [number, number], b: readonly [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const nearest = (pos: ReadonlyMap<string, readonly [number, number]>): number => {
  const at = [...pos.values()];
  let least = Infinity;
  for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) least = Math.min(least, dist(at[i]!, at[j]!));
  return least;
};

describe("arrangements", () => {
  const nodes = library();
  const drawn: Arrange[] = ARRANGE_IDS.filter((id) => id !== "web");

  it("names every arrangement once, and the web has no places of its own", () => {
    expect(ARRANGE_OPTIONS.map((o) => o.id)).toEqual([...ARRANGE_IDS]);
    expect(arrange("web", input(nodes))).toBeNull();
    expect(isArrange("wheel")).toBe(true);
    expect(isArrange("spiral")).toBe(true);
    expect(isArrange("stack")).toBe(false);
    expect(isArrange(undefined)).toBe(false);
  });

  it("gives every arrangement a number key in the list's order, and knows which ones need dates", () => {
    expect(ARRANGE_IDS.map(arrangeKey)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(ARRANGE_IDS.map((id) => arrangeOfKey(arrangeKey(id)))).toEqual([...ARRANGE_IDS]);
    for (const key of ["0", "9", "a", "12", ""]) expect(arrangeOfKey(key)).toBeNull();
    expect([...ARRANGE_DATED]).toEqual(["timeline", "spiral"]);
  });

  it.each(drawn)("%s gives every page one place, and no two pages the same one", (mode) => {
    const out = arrange(mode, input(nodes))!;
    expect(out.pos.size).toBe(nodes.length);
    for (const n of nodes) {
      const p = out.pos.get(n.id)!;
      expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
    }
    // nearer than a small page's radius would read as one dot
    expect(nearest(out.pos)).toBeGreaterThan(4);
  });

  it.each(drawn)("%s is the same picture for the same pages", (mode) => {
    const a = arrange(mode, input(nodes))!;
    const b = arrange(mode, input([...nodes].reverse()))!;
    for (const n of nodes) expect(b.pos.get(n.id)).toEqual(a.pos.get(n.id));
  });

  it.each(drawn)("%s copes with nothing and with one page", (mode) => {
    expect(arrange(mode, input([]))!.pos.size).toBe(0);
    const one = arrange(mode, input(nodes.slice(0, 1)))!;
    expect(one.pos.size).toBe(1);
  });
});

describe("helpers", () => {
  it("cuts the grid to the 90th-percentile radius", () => {
    const rs = [2, 2, 2, 2, 2, 2, 2, 2, 2, 40].map((r, i) => ({ ...library(1)[0]!, id: `n${i}`, r }));
    expect(cellOf(rs.slice(0, 9), 5)).toBe(9);
    expect(cellOf(rs, 5)).toBe(85);
    expect(cellOf([])).toBe(16);
  });

  it("groups in the given order, unlisted groups after them by size, pages most important first", () => {
    const g = grouped(library(40), ["Vision", "Language models"]);
    expect(g.map((x) => x.group)).toEqual(["Vision", "Language models", "Other areas", "Reasoning"]);
    expect(g[0]!.nodes.map((n) => n.score)).toEqual([...g[0]!.nodes.map((n) => n.score)].sort((a, b) => b - a));
  });

  it("spirals pages out from the most important without overlap", () => {
    const list = library(120).slice(0, 60);
    const disc = sunflower(list);
    expect(disc.at[0]).toEqual([0, 0]);
    for (let i = 0; i < list.length; i++) {
      expect(Math.hypot(...disc.at[i]!) + list[i]!.r).toBeLessThanOrEqual(disc.r + 1e-9);
      for (let j = i + 1; j < list.length; j++) expect(dist(disc.at[i]!, disc.at[j]!)).toBeGreaterThan(Math.min(list[i]!.r, list[j]!.r));
    }
  });

  it("packs islands so that no disc touches another", () => {
    const slots = [90, 70, 60, 40, 40, 25, 20].map((r) => ({ r, w: 120, h: 30 }));
    const at = packSlots(slots, 20);
    expect(at[0]).toEqual([0, 0]);
    for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) expect(dist(at[i]!, at[j]!)).toBeGreaterThanOrEqual(slots[i]!.r + slots[j]!.r + 20);
  });
});

describe("islands", () => {
  const nodes = library();
  const out = islands(input(nodes));
  const blobs = out.guides.filter((g): g is Extract<Guide, { kind: "blob" }> => g.kind === "blob");

  it("draws one ground and one counted name per theme, the largest theme in the middle", () => {
    expect(blobs).toHaveLength(GROUPS.length);
    expect(blobs[0]).toMatchObject({ x: 0, y: 0, color: "colour of Language models" });
    expect(labels(out.guides).map((l) => [l.text, l.sub])).toEqual([
      ["Language models", "120"],
      ["Vision", "72"],
      ["Reasoning", "24"],
      ["Other areas", "24"],
    ]);
  });

  it("keeps every page on its own island, and the islands apart", () => {
    const byGroup = new Map(labels(out.guides).map((l, i) => [l.text, blobs[i]!] as const));
    for (const n of nodes) {
      const blob = byGroup.get(n.group)!;
      expect(dist(out.pos.get(n.id)!, [blob.x, blob.y]) + n.r).toBeLessThanOrEqual(blob.r);
    }
    for (let i = 0; i < blobs.length; i++) for (let j = i + 1; j < blobs.length; j++) expect(dist([blobs[i]!.x, blobs[i]!.y], [blobs[j]!.x, blobs[j]!.y])).toBeGreaterThan(blobs[i]!.r + blobs[j]!.r);
  });

  it("puts a theme's most important page in the middle of its island", () => {
    expect(out.pos.get("p0")).toEqual([0, 0]);
  });
});

describe("shelves", () => {
  const nodes = library();
  const out = shelves(input(nodes));
  const xs = (group: string, type: string) => nodes.filter((n) => n.group === group && n.type === type).map((n) => out.pos.get(n.id)![0]);
  const ys = (group: string) => nodes.filter((n) => n.group === group).map((n) => out.pos.get(n.id)![1]);

  it("starts a type at the same place on every shelf, in reading order", () => {
    const starts = TYPES.map((t) => Math.min(...xs("Language models", t)));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    for (const g of GROUPS) TYPES.forEach((t, i) => xs(g, t).length && expect(Math.min(...xs(g, t))).toBeCloseTo(starts[i]!));
  });

  it("stacks the shelves in the legend's order without sharing a row", () => {
    for (let i = 1; i < GROUPS.length; i++) expect(Math.min(...ys(GROUPS[i]!))).toBeGreaterThan(Math.max(...ys(GROUPS[i - 1]!)));
  });

  it("names every type and every theme, with its count and colour", () => {
    const named = labels(out.guides);
    expect(named.filter((l) => l.size === "small").map((l) => l.text)).toEqual(["papers", "ideas", "questions"]);
    expect(named.filter((l) => l.size === "axis").map((l) => [l.text, l.sub, l.color])).toEqual(GROUPS.map((g) => [g, String(nodes.filter((n) => n.group === g).length), `colour of ${g}`]));
    expect(out.guides.filter((g) => g.kind === "line")).toHaveLength(GROUPS.length);
  });
});

describe("timeline", () => {
  const nodes = library();
  const out = timeline(input(nodes));

  it("runs time left to right and keeps the undated pages before the first day", () => {
    const dated = nodes.filter((n) => n.when != null).sort((a, b) => a.when! - b.when!);
    for (let i = 1; i < dated.length; i++) expect(out.pos.get(dated[i]!.id)![0]).toBeGreaterThanOrEqual(out.pos.get(dated[i - 1]!.id)![0]);
    const first = out.pos.get(dated[0]!.id)![0];
    for (const n of nodes.filter((x) => x.when == null)) expect(out.pos.get(n.id)![0]).toBeLessThan(first);
  });

  it("gives each theme a lane of its own", () => {
    const span = (g: string) => nodes.filter((n) => n.group === g).map((n) => out.pos.get(n.id)![1]);
    for (let i = 1; i < GROUPS.length; i++) expect(Math.min(...span(GROUPS[i]!))).toBeGreaterThan(Math.max(...span(GROUPS[i - 1]!)));
    expect(out.guides.filter((g) => g.kind === "band")).toHaveLength(GROUPS.length);
  });

  it("rules a line per year and names the block of undated pages", () => {
    const named = labels(out.guides).map((l) => l.text);
    expect(named).toEqual(expect.arrayContaining(["2023", "2024", "No date", ...GROUPS]));
  });

  it("is wide enough to fill a screen", () => {
    const at = [...out.pos.values()];
    const w = Math.max(...at.map((p) => p[0])) - Math.min(...at.map((p) => p[0]));
    const h = Math.max(...at.map((p) => p[1])) - Math.min(...at.map((p) => p[1]));
    expect(w / h).toBeGreaterThan(1.2);
  });

  it("without a date on any page it falls back to the shelves", () => {
    const none = nodes.map((n) => ({ ...n, when: null }));
    expect(timeline(input(none)).pos).toEqual(shelves(input(none)).pos);
  });

  it("names months when the dates fall inside one year, quarters past a year of them, and the two ends for a few weeks", () => {
    const text = (a: number, b: number) => timeTicks(a, b).map((t) => t.text);
    expect(text(Date.UTC(2021, 0, 5), Date.UTC(2024, 5, 1))).toEqual(["2021", "2022", "2023", "2024"]);
    expect(text(Date.UTC(2024, 2, 20), Date.UTC(2024, 7, 10))).toEqual(["Apr 2024", "May", "Jun", "Jul", "Aug"]);
    expect(text(Date.UTC(2023, 9, 20), Date.UTC(2024, 2, 10))).toEqual(["Nov 2023", "Dec", "Jan 2024", "Feb", "Mar"]);
    expect(text(Date.UTC(2023, 2, 1), Date.UTC(2024, 9, 1))).toEqual(["Apr 2023", "Jul", "Oct", "Jan 2024", "Apr", "Jul", "Oct"]);
    expect(timeTicks(Date.UTC(2024, 4, 12), Date.UTC(2024, 4, 19))).toEqual([
      { t: Date.UTC(2024, 4, 12), text: "12 May 2024", end: "first" },
      { t: Date.UTC(2024, 4, 19), text: "19 May 2024", end: "last" },
    ]);
    expect(text(Date.UTC(2024, 4, 12), Date.UTC(2024, 4, 12))).toEqual(["12 May 2024"]);
    // a library within one year still gets a scale on the picture
    const spring = nodes.map((n, i) => ({ ...n, when: n.when == null ? null : Date.UTC(2024, 2, 20) + (i % 140) * DAY }));
    expect(labels(timeline(input(spring)).guides).map((l) => l.text)).toEqual(expect.arrayContaining(["Apr 2024", "May", "Jun", "Jul", "Aug"]));
  });

  it("stacks the pages that share one moment without two in one place, and stays quick with a thousand of them", () => {
    const year = Array.from({ length: 1200 }, (_, i) => ({ ...nodes[i % nodes.length]!, id: `y${i}`, when: Date.UTC(2020 + (i % 3), 6, 1) }));
    const t = performance.now();
    const laid = timeline(input(year));
    expect(performance.now() - t).toBeLessThan(1500);
    expect(new Set([...laid.pos.values()].map((p) => `${p[0].toFixed(2)}:${p[1].toFixed(2)}`)).size).toBe(1200);
  });
});

describe("wheel", () => {
  const nodes = library();
  const out = wheel(input(nodes));
  const radius = (id: string) => Math.hypot(...out.pos.get(id)!);

  it("keeps every type on a ring of its own, in reading order from the middle", () => {
    const band = (t: string) => nodes.filter((n) => n.type === t).map((n) => radius(n.id));
    for (let i = 1; i < TYPES.length; i++) expect(Math.min(...band(TYPES[i]!))).toBeGreaterThan(Math.max(...band(TYPES[i - 1]!)));
    const rings = out.guides.filter((g) => g.kind === "ring");
    expect(rings).toHaveLength(TYPES.length + 1);
  });

  it("gives every theme one slice: its pages never sit in another theme's angle", () => {
    const angle = (id: string) => {
      const [x, y] = out.pos.get(id)!;
      // clockwise from the top, where the wheel is open
      return (Math.atan2(y, x) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI);
    };
    const spans = GROUPS.map((g) => nodes.filter((n) => n.group === g).map((n) => angle(n.id)));
    for (let i = 1; i < spans.length; i++) expect(Math.min(...spans[i]!)).toBeGreaterThan(Math.max(...spans[i - 1]!));
  });

  it("names the themes round the rim and the types on the rings", () => {
    const named = labels(out.guides);
    expect(named.filter((l) => l.size === "axis").map((l) => l.text)).toEqual([...GROUPS]);
    expect(named.filter((l) => l.size === "small").map((l) => l.text)).toEqual(["papers", "ideas", "questions"]);
  });
});

describe("orbit", () => {
  const nodes = library();
  const far = (out: ReturnType<typeof orbit>, id: string) => Math.hypot(...out.pos.get(id)!);

  it("puts the chosen page in the middle, its links on the first ring, their links on the second, the rest beyond", () => {
    const out = orbit(input(nodes, { centre: "p3" }));
    expect(out.pos.get("p3")).toEqual([0, 0]);
    const first = ["p0", "p29", "p30", "p31"];
    const second = ["p1", "p2", "p4", "p12"];
    const rest = ["p100", "p200", "p239"];
    expect(Math.max(...first.map((id) => far(out, id)))).toBeLessThan(Math.min(...second.map((id) => far(out, id))));
    expect(Math.max(...second.map((id) => far(out, id)))).toBeLessThan(Math.min(...rest.map((id) => far(out, id))));
    expect(labels(out.guides).map((l) => l.text)).toEqual(["4 linked", "11 two links away", "224 farther"]);
  });

  it("defaults to the most linked page, and ignores a centre that is not drawn", () => {
    expect(orbit(input(nodes)).pos.get("p0")).toEqual([0, 0]);
    expect(orbit(input(nodes, { centre: "gone" })).pos.get("p0")).toEqual([0, 0]);
  });

  it("keeps the links that lead outwards strong and quietens the rest", () => {
    const out = orbit(input(nodes, { centre: "p0" }));
    expect(out.edge!("p0", "p5")).toBe(1.4);
    expect(out.edge!("p5", "p0")).toBe(1.4);
    expect(out.edge!("p5", "p35")).toBe(0.7);
    expect(out.edge!("p100", "p200")).toBe(0.05);
  });
});

describe("hubs", () => {
  const nodes = library();
  const blobs = (guides: readonly Guide[]) => guides.filter((g): g is Extract<Guide, { kind: "blob" }> => g.kind === "blob");
  const out = hubs(input(nodes, { title: (id) => `Page ${id}` }));
  const discOf = (id: string) => blobs(out.guides).find((b) => dist([b.x, b.y], out.pos.get(id)!) <= b.r)!;

  it("names a disc after its hub, counted, and puts the hub in the middle with a ring round it", () => {
    const names = labels(out.guides).filter((l) => l.size === "region");
    expect(names[0]!.text).toBe("Page p0");
    // p0 is linked to twelve pages; eight of them are hubs themselves, four stay with it, and so do those four's own
    expect(names[0]!.sub).toBe("17");
    const disc = discOf("p0");
    expect(out.pos.get("p0")).toEqual([disc.x, disc.y]);
    const rings = out.guides.filter((g): g is Extract<Guide, { kind: "ring" }> => g.kind === "ring");
    expect(rings).toHaveLength(names.length - 1);
    expect(rings.some((r) => r.x === disc.x && r.y === disc.y && r.r > nodes[0]!.r)).toBe(true);
  });

  it("gathers a page with the hub it is linked to, a page two links away with its neighbour's hub", () => {
    for (const id of ["p9", "p10", "p11", "p12"]) expect(discOf(id)).toBe(discOf("p0"));
    // p9 is no hub, so the three pages only it links to follow it to p0
    for (const id of ["p47", "p48", "p49"]) expect(discOf(id)).toBe(discOf("p0"));
    // p1 is a hub: its own three pages are with it, not with p0
    expect(discOf("p1")).not.toBe(discOf("p0"));
    for (const id of ["p23", "p24", "p25"]) expect(discOf(id)).toBe(discOf("p1"));
  });

  it("keeps the pages no hub reaches together, named as such, in the neutral colour", () => {
    const loose = labels(out.guides).find((l) => l.text === NO_HUB)!;
    expect(loose).toBeDefined();
    const disc = discOf("p200");
    expect(disc.color).toBe("colour of ");
    expect(discOf("p239")).toBe(disc);
    expect(Number(loose.sub)).toBe(nodes.length - blobs(out.guides).filter((b) => b !== disc).length - 12 * 3 - 4);
  });

  it("lights the links between a hub and its own pages and quietens the rest", () => {
    expect(out.edge!("p0", "p9")).toBe(1.6);
    expect(out.edge!("p24", "p1")).toBe(1.6);
    expect(out.edge!("p0", "p1")).toBe(0.12);
    expect(out.edge!("p100", "p200")).toBe(0.12);
  });

  it("without links there is no hub: one disc holds every page", () => {
    const alone = hubs(input(nodes, { neighbors: () => [] }));
    expect(labels(alone.guides).map((l) => l.text)).toEqual([NO_HUB]);
    expect(blobs(alone.guides)).toHaveLength(1);
    expect(alone.pos.size).toBe(nodes.length);
  });

  it("cuts a long hub name short", () => {
    const long = hubs(input(nodes, { title: () => "A very long page title that would cover its neighbours' names" }));
    const name = labels(long.guides).find((l) => l.size === "region" && l.text !== NO_HUB)!.text;
    expect(name.length).toBeLessThanOrEqual(30);
    expect(name.endsWith("\u2026")).toBe(true);
  });
});

describe("spiral", () => {
  const nodes = library();
  const far = (out: ReturnType<typeof spiral>, id: string) => Math.hypot(...out.pos.get(id)!);
  const out = spiral(input(nodes));
  const dated = nodes.filter((n) => n.when != null).sort((a, b) => a.when! - b.when!);
  const undated = nodes.filter((n) => n.when == null);

  it("winds the dated pages outwards in the order they happened", () => {
    for (let i = 1; i < dated.length; i++) expect(far(out, dated[i]!.id)).toBeGreaterThan(far(out, dated[i - 1]!.id));
    // clockwise from the top: the first page is above the middle
    const first = out.pos.get(dated[0]!.id)!;
    expect(first[1]).toBeLessThan(0);
  });

  it("keeps the pages without a date together in the middle, and says what they are", () => {
    expect(Math.max(...undated.map((n) => far(out, n.id)))).toBeLessThan(far(out, dated[0]!.id));
    expect(labels(out.guides).filter((l) => l.size === "small").map((l) => l.text)).toEqual(["No date"]);
  });

  it("strings the pages on one thread and writes the years along it, never upside down", () => {
    const threads = out.guides.filter((g): g is Extract<Guide, { kind: "path" }> => g.kind === "path");
    expect(threads).toHaveLength(1);
    expect(threads[0]!.points.length).toBeGreaterThan(40);
    const words = labels(out.guides).filter((l) => l.size === "axis");
    expect(words.map((l) => l.text)).toEqual(["2023", "2024"]);
    for (const w of words) {
      const turn = (((w.angle ?? 0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      expect(turn <= Math.PI / 2 + 1e-9 || turn >= (3 * Math.PI) / 2 - 1e-9).toBe(true);
    }
  });

  it("opens with the first page's month when no year starts there", () => {
    const later = nodes.map((n) => (n.when == null ? n : { ...n, when: n.when + 70 * DAY }));
    expect(labels(spiral(input(later)).guides).filter((l) => l.size === "axis").map((l) => l.text)).toEqual(["Mar 2023", "2024", "2025"]);
  });

  it("without a date on any page it is one disc, with no thread", () => {
    const none = spiral(input(nodes.map((n) => ({ ...n, when: null }))));
    expect(none.pos.size).toBe(nodes.length);
    expect(none.guides).toEqual([]);
  });

  it("leaves no hole in the middle when every page has a date", () => {
    const all = nodes.filter((n) => n.when != null);
    const tight = spiral(input(all));
    expect(far(tight, dated[0]!.id)).toBeLessThan(far(out, dated[0]!.id));
    expect(labels(tight.guides).some((l) => l.text === "No date")).toBe(false);
  });
});
