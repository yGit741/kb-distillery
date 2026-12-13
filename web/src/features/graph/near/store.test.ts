import { DEFAULT_THRESHOLD, type NearFile } from "./model";
import { nearActive, thresholdParam, useNear } from "./store";

const file = (kb: string): NearFile => ({ kb, k: 10, floor: 0.65, kbs: {}, pages: {} });
const ref = { kb: "you", slug: "maps", title: "Maps", type: "concept" };

beforeEach(() => {
  useNear.setState({ home: null, panel: false, listFor: null, threshold: DEFAULT_THRESHOLD, global: false, seeds: [], expanded: [] });
});

describe("useNear", () => {
  it("is off until a near file is set, and on once something is asked for", () => {
    expect(nearActive(useNear.getState())).toBe(false);
    useNear.getState().show("radar");
    expect(nearActive(useNear.getState())).toBe(false); // no near file: nothing to draw
    useNear.getState().setHome(file("me"));
    expect(nearActive(useNear.getState())).toBe(false); // a new knowledge base starts clean
    useNear.getState().show("radar");
    expect(nearActive(useNear.getState())).toBe(true);
  });

  it("the node menu lists a page's neighbours in the panel", () => {
    useNear.getState().openList("radar");
    expect(useNear.getState()).toMatchObject({ listFor: "radar", panel: true });
    useNear.getState().setPanel(false);
    expect(useNear.getState()).toMatchObject({ listFor: null, panel: false });
  });

  it("show and expand add each page once", () => {
    const s = useNear.getState();
    s.show("radar");
    s.show("radar");
    s.show("lidar");
    s.expand(ref);
    s.expand({ ...ref });
    expect(useNear.getState().seeds).toEqual(["radar", "lidar"]);
    expect(useNear.getState().expanded).toEqual([ref]);
  });

  it("clear takes the neighbours off and keeps the near file", () => {
    const s = useNear.getState();
    s.setHome(file("me"));
    s.show("radar");
    s.expand(ref);
    s.setGlobal(true);
    s.setThreshold(0.8);
    s.clear();
    expect(useNear.getState()).toMatchObject({ seeds: [], expanded: [], global: false, threshold: DEFAULT_THRESHOLD });
    expect(useNear.getState().home?.kb).toBe("me");
  });

  it("a refreshed near file of the same knowledge base keeps what is drawn; another one starts over", () => {
    const s = useNear.getState();
    s.setHome(file("me"));
    s.show("radar");
    s.setHome(file("me"));
    expect(useNear.getState().seeds).toEqual(["radar"]);
    s.setHome(file("other"));
    expect(useNear.getState().seeds).toEqual([]);
  });
});

describe("thresholdParam", () => {
  it("reads ?near=0.8, and falls back to the default for anything else", () => {
    expect(thresholdParam(undefined)).toBeNull();
    expect(thresholdParam("")).toBeNull();
    expect(thresholdParam("0.8")).toBe(0.8);
    expect(thresholdParam("1")).toBe(DEFAULT_THRESHOLD);
    expect(thresholdParam("yes")).toBe(DEFAULT_THRESHOLD);
  });
});
