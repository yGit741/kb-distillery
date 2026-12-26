import { beforeEach, describe, expect, it } from "vitest";
import { growAt, growDuration, growMoment, growOrder, growShown, useGrow } from "./grow";

const DAY = 86_400_000;
const t = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);

describe("the order pages appear in", () => {
  const whens = new Map([
    ["b", t(2023, 3, 2)],
    ["a", t(2023, 3, 2)],
    ["late", t(2024, 7, 9)],
    ["first", t(2022, 11, 30)],
  ]);
  const order = growOrder(["a", "b", "undated", "late", "first", "also-undated"], whens);

  it("runs by date, keeps same-day pages in the given order, and puts the pages without a date last, together", () => {
    expect([...order.rank].sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0]))).toEqual([
      ["first", 0],
      ["a", 1],
      ["b", 2],
      ["late", 3],
      ["also-undated", 4],
      ["undated", 4],
    ]);
    expect(order).toMatchObject({ dated: 4, total: 6, times: [t(2022, 11, 30), t(2023, 3, 2), t(2023, 3, 2), t(2024, 7, 9)] });
  });

  it("shows the first page at once, the dated pages at an even pace, and every page when the time is up", () => {
    const all = growDuration(order.dated);
    expect(growShown(order, 0)).toBe(1);
    expect(growShown(order, all / 2)).toBe(3);
    expect(growShown(order, all - 1)).toBe(4);
    expect(growShown(order, all)).toBe(6);
    // nothing is dated: nothing to replay
    expect(growShown(growOrder(["x", "y"], new Map()), 0)).toBe(2);
  });

  it("jumps in steps under reduced motion", () => {
    const many = growOrder(Array.from({ length: 100 }, (_, i) => `p${i}`), new Map(Array.from({ length: 100 }, (_, i) => [`p${i}`, t(2023, 1, 1) + i * DAY] as const)));
    const all = growDuration(100);
    expect(growShown(many, all * 0.05, 10)).toBe(0);
    expect(growShown(many, all * 0.19, 10)).toBe(10);
    expect(growShown(many, all * 0.95, 10)).toBe(90);
    expect(growShown(many, all, 10)).toBe(100);
  });

  it("takes between six and sixteen seconds", () => {
    expect(growDuration(10)).toBe(6000);
    expect(growDuration(500)).toBe(9000);
    expect(growDuration(5000)).toBe(16000);
  });

  it("names the moment by its month, or by its day when the library spans a few months", () => {
    expect(growMoment(t(2023, 3, 14), t(2022, 1, 1), t(2024, 1, 1))).toBe("March 2023");
    expect(growMoment(t(2023, 3, 14), t(2023, 2, 1), t(2023, 4, 1))).toBe("14 March 2023");
    expect(growAt(order, 0)).toEqual({ shown: 0, total: 6, moment: "" });
    expect(growAt(order, 2)).toEqual({ shown: 2, total: 6, moment: "March 2023" });
    // the pages without a date join after the last dated one
    expect(growAt(order, 6)).toEqual({ shown: 6, total: 6, moment: "July 2024" });
  });
});

describe("the replay's commands", () => {
  beforeEach(() => useGrow.getState().stop());

  it("starts from the first page, pauses and goes on, and starts again from the end", () => {
    const run = useGrow.getState().run;
    useGrow.getState().start();
    expect(useGrow.getState()).toMatchObject({ on: true, playing: true, done: false, run: run + 1 });
    useGrow.getState().toggle();
    expect(useGrow.getState().playing).toBe(false);
    useGrow.getState().toggle();
    expect(useGrow.getState().playing).toBe(true);
    useGrow.getState().report({ shown: 6, total: 6, moment: "July 2024", done: true });
    expect(useGrow.getState()).toMatchObject({ playing: false, done: true, shown: 6, moment: "July 2024" });
    useGrow.getState().toggle();
    expect(useGrow.getState()).toMatchObject({ playing: true, done: false, shown: 0, run: run + 2 });
  });

  it("stop puts every page back and forgets where it was; a toggle then does nothing", () => {
    useGrow.getState().start();
    useGrow.getState().report({ shown: 3, total: 6, moment: "March 2023" });
    useGrow.getState().stop();
    expect(useGrow.getState()).toMatchObject({ on: false, playing: false, shown: 0, total: 0, moment: "" });
    useGrow.getState().toggle();
    expect(useGrow.getState().on).toBe(false);
  });
});
