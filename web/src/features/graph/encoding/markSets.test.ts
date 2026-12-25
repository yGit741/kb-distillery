import { resetAllVariants, setVariant, VARIANTS } from "@/components/variants";
import { graphLook, LOOK_VARIANT, LOOKS, MARK_SET_VARIANT, MARK_SETS, markArt, markSet } from "./markSets";
import type { NodeMark } from "./spec";

const CONCEPTS: NodeMark[] = ["idea", "question", "topic", "equals", "plus", "triangle", "diamond"];
const CLASSIC: NodeMark[] = ["source", "person", "collection", "repo", "ring", "dot"];

afterEach(() => resetAllVariants());

describe("icon sets", () => {
  it("are the options of the chooser, with the classic drawing first", () => {
    expect(VARIANTS[MARK_SET_VARIANT]!.options.map((o) => o.id)).toEqual([...MARK_SETS]);
    expect(VARIANTS[LOOK_VARIANT]!.options.map((o) => o.id)).toEqual([...LOOKS]);
    expect(MARK_SETS[0]).toBe("rings");
    expect(LOOKS[0]).toBe("flat");
  });

  it("rings keeps every mark as it was, and no set redraws a source, a person or a collection", () => {
    for (const mark of [...CONCEPTS, ...CLASSIC]) expect(markArt("rings", mark)).toBeNull();
    for (const set of MARK_SETS) for (const mark of CLASSIC) expect(markArt(set, mark, "paper")).toBeNull();
  });

  it("pictograms draws a picture in a hollow ring where a page has one, by its mark or its type", () => {
    const idea = markArt("pictograms", "idea")!;
    expect(idea.solid).toBe(false);
    expect(idea.inner?.d).toBeTruthy();
    const thing = markArt("pictograms", "topic", "resource")!;
    const maths = markArt("pictograms", "topic", "math-tool")!;
    expect(new Set([idea.inner!.d, thing.inner!.d, maths.inner!.d]).size).toBe(3);
    // a model and a dataset are things too: the same picture
    expect(markArt("pictograms", "topic", "dataset")!.inner!.d).toBe(thing.inner!.d);
    // no picture of its own: the classic ring stays
    expect(markArt("pictograms", "question")).toBeNull();
  });

  it("shapes gives each concept mark a solid silhouette of its own", () => {
    const bodies = (["idea", "equals", "plus", "triangle", "diamond"] as NodeMark[]).map((m) => markArt("shapes", m)!);
    expect(bodies.every((a) => a.solid && !a.inner)).toBe(true);
    expect(new Set(bodies.map((a) => a.body)).size).toBe(bodies.length);
    for (const a of bodies) expect(a.reach).toBeGreaterThan(1);
  });

  it("badges is a solid disc with the picture cut out, drawn only when the mark is big enough", () => {
    for (const mark of ["idea", "question", "topic"] as NodeMark[]) {
      const art = markArt("badges", mark)!;
      expect(art.solid).toBe(true);
      expect(art.inner?.detail).toBe(true);
      expect(art.reach).toBe(1);
    }
    expect(markArt("badges", "topic", "benchmark")!.inner!.d).toBe(markArt("pictograms", "topic", "benchmark")!.inner!.d);
  });

  it("hands back the same drawing for the same mark, so a canvas can cache its path", () => {
    expect(markArt("shapes", "idea")).toBe(markArt("shapes", "idea"));
    expect(markArt("badges", "topic", "model")).toBe(markArt("badges", "topic", "model"));
  });
});

describe("the chosen set and look", () => {
  it("follow the chooser, and fall back when the saved choice is not one of theirs", () => {
    expect(markSet()).toBe("rings");
    expect(graphLook()).toBe("flat");
    setVariant(MARK_SET_VARIANT, "badges");
    setVariant(LOOK_VARIANT, "glow");
    expect(markSet()).toBe("badges");
    expect(graphLook()).toBe("glow");
    resetAllVariants();
    expect(markSet()).toBe("rings");
    expect(graphLook()).toBe("flat");
  });
});
