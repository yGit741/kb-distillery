import { composePicture, pictureKey, pictureName, type PictureInput } from "./picture";

/** A canvas that records what is drawn on it (jsdom has none). */
function fakeCanvas() {
  const calls: { op: string; args: unknown[] }[] = [];
  // text is as wide as its letters at the font size set, as on a real canvas
  const state: Record<string, unknown> = { font: "10px sans" };
  state.measureText = (t: string) => ({ width: t.length * 0.55 * Number(/([\d.]+)px/.exec(String(state.font))?.[1] ?? 10) });
  const ctx = new Proxy(state, {
    get: (t, name: string) => (name in t ? t[name] : (...args: unknown[]) => void calls.push({ op: name, args })),
    set: (t, name: string, value) => {
      t[name] = value;
      return true;
    },
  });
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, calls };
}

const layer = {} as CanvasImageSource;
const base: PictureInput = { layers: [layer, layer], width: 800, height: 600, ratio: 2, ground: "ground", text: "text", muted: "muted", font: "sans", key: [], caption: "Islands, 12 pages" };
const KEY = [
  { label: "Language models", color: "blue", count: 148 },
  { label: "Vision", color: "green", count: 68 },
];

describe("pictureName", () => {
  it("says what the picture shows and the day it was taken", () => {
    expect(pictureName("islands", new Date(2026, 11, 26))).toBe("graph-islands-2026-12-26.png");
    expect(pictureName("web", new Date(2027, 0, 5))).toBe("graph-web-2027-01-05.png");
  });
});

describe("pictureKey", () => {
  const groups = new Map([
    ["Other areas", { color: "grey", count: 30 }],
    ["Vision", { color: "green", count: 8 }],
    ["Language models", { color: "blue", count: 20 }],
    ["No area", { color: "silver", count: 90 }],
  ]);

  it("lists the groups by size, the catch-alls after them in the given order", () => {
    expect(pictureKey(groups, ["Other areas", "No area"]).map((k) => k.label)).toEqual(["Language models", "Vision", "Other areas", "No area"]);
  });

  it("folds what does not fit into one closing row that counts them", () => {
    const many = new Map(Array.from({ length: 20 }, (_, i) => [`Theme ${String(i).padStart(2, "0")}`, { color: "c", count: 40 - i }] as const));
    const rows = pictureKey(many, [], 16);
    expect(rows).toHaveLength(16);
    expect(rows[15]).toEqual({ label: "5 more", color: "", count: 25 + 24 + 23 + 22 + 21 });
  });
});

describe("composePicture", () => {
  it("draws the ground, then every layer at the graph's size, then the caption", () => {
    const { canvas, calls } = fakeCanvas();
    expect(composePicture(base, () => canvas)).toBe(canvas);
    expect([canvas.width, canvas.height]).toEqual([800, 600]);
    const ops = calls.map((c) => c.op);
    expect(ops.indexOf("fillRect")).toBeLessThan(ops.indexOf("drawImage"));
    expect(calls.filter((c) => c.op === "drawImage").map((c) => c.args.slice(1))).toEqual([
      [0, 0, 800, 600],
      [0, 0, 800, 600],
    ]);
    expect(calls.filter((c) => c.op === "fillText").map((c) => c.args[0])).toEqual(["Islands, 12 pages"]);
    // no legend: no colour dot
    expect(ops).not.toContain("arc");
  });

  it("puts the legend where the graph has left room for it", () => {
    const { canvas, calls } = fakeCanvas();
    composePicture({ ...base, key: KEY, keyAt: { left: 100, top: 40 } }, () => canvas);
    expect(canvas.width).toBe(800);
    expect(calls.filter((c) => c.op === "arc")).toHaveLength(2);
    const words = calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
    expect(words).toEqual(["Language models", "148", "Vision", "68", "Islands, 12 pages"]);
    // 40 CSS px from the top, at the picture's pixel ratio, and against the right edge
    const [x, y, w] = calls.find((c) => c.op === "roundRect")!.args as number[];
    expect(y).toBe(80);
    expect(x! + w!).toBe(800 - 16);
  });

  it("makes the legend smaller, not wider, when the room the graph left is narrower than it", () => {
    const wide = fakeCanvas();
    composePicture({ ...base, key: KEY, keyAt: { left: 100, top: 40 } }, () => wide.canvas);
    const full = (wide.calls.find((c) => c.op === "roundRect")!.args as number[])[2]!;
    // room for nine tenths of it: 8 CSS px stay free at the right edge
    const left = (800 - 16 - full * 0.9) / 2;
    const tight = fakeCanvas();
    composePicture({ ...base, key: KEY, keyAt: { left, top: 40 } }, () => tight.canvas);
    const [x, , w] = tight.calls.find((c) => c.op === "roundRect")!.args as number[];
    expect(tight.canvas.width).toBe(800);
    expect(w!).toBeLessThan(full);
    expect(x!).toBeGreaterThanOrEqual(left * 2);
    expect(x! + w!).toBeLessThanOrEqual(800 - 16 + 1);
  });

  it("gives the legend a strip of its own when the graph left it no room", () => {
    const { canvas, calls } = fakeCanvas();
    composePicture({ ...base, key: KEY, keyAt: null }, () => canvas);
    expect(canvas.width).toBeGreaterThan(800);
    // the graph keeps its size and place
    expect(calls.find((c) => c.op === "drawImage")!.args.slice(1)).toEqual([0, 0, 800, 600]);
    expect((calls.find((c) => c.op === "roundRect")!.args[0] as number)).toBeGreaterThanOrEqual(800);
  });

  it("is nothing without a layer, a size or a drawing context", () => {
    const { canvas } = fakeCanvas();
    expect(composePicture({ ...base, layers: [] }, () => canvas)).toBeNull();
    expect(composePicture({ ...base, width: 0 }, () => canvas)).toBeNull();
    expect(composePicture(base, () => ({ getContext: () => null }) as unknown as HTMLCanvasElement)).toBeNull();
  });
});
