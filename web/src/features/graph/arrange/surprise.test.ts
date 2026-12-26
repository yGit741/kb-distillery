import { surprisePick } from "./surprise";

describe("surprisePick", () => {
  const links = new Map([["a", 5], ["b", 3], ["c", 2], ["d", 0], ["e", 7]]);
  const count = (id: string) => links.get(id) ?? 0;
  const ids = [...links.keys()];

  it("picks among the pages with three or more drawn links, wherever the dice fall", () => {
    expect(surprisePick(ids, count, null, () => 0)).toBe("a");
    expect(surprisePick(ids, count, null, () => 0.5)).toBe("b");
    expect(surprisePick(ids, count, null, () => 0.999)).toBe("e");
    // a random source that returns 1 would run off the end
    expect(surprisePick(ids, count, null, () => 1)).toBe("e");
  });

  it("never picks the page already in the middle, so a second press moves on", () => {
    for (const r of [0, 0.3, 0.6, 0.99]) expect(surprisePick(ids, count, "a", () => r)).not.toBe("a");
    expect(surprisePick(["a"], count, "a")).toBeNull();
  });

  it("settles for any linked page when none has three links, and for nothing when none is linked", () => {
    expect(surprisePick(["c", "d"], count, null, () => 0.9)).toBe("c");
    expect(surprisePick(["d"], count)).toBeNull();
    expect(surprisePick([], count)).toBeNull();
  });
});
