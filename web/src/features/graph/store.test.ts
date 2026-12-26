import { withFlag } from "@/flags/testing";
import { DEFAULT_PREFS, loadPrefs, savePrefs, useGraphUi } from "./store";

const ALL = ["paper", "course", "topic", "idea", "person"];
const DEFAULTS = ["topic", "idea"];

beforeEach(() => {
  localStorage.clear();
  useGraphUi.setState({ ...DEFAULT_PREFS, story: "", shownTypes: undefined, shownDepths: null, search: "", rules: [], typeLabels: new Set(), view: null, revealed: new Set(), flyout: null, fitTick: 0 });
});

describe("type visibility", () => {
  it("starts from the schema default (concepts, people off) and toggles from there", () => {
    useGraphUi.getState().toggleType("person", ALL, DEFAULTS);
    expect([...(useGraphUi.getState().shownTypes ?? [])].sort()).toEqual(["idea", "person", "topic"]);
    useGraphUi.getState().toggleType("topic", ALL, DEFAULTS);
    expect([...(useGraphUi.getState().shownTypes ?? [])].sort()).toEqual(["idea", "person"]);
  });
  it("turning every type on is stored as null (no filter)", () => {
    useGraphUi.getState().setLayerTypes(["paper", "course", "person"], true, ALL, DEFAULTS);
    expect(useGraphUi.getState().shownTypes).toBeNull();
  });
  it("hides a whole layer", () => {
    useGraphUi.setState({ shownTypes: null });
    useGraphUi.getState().setLayerTypes(["paper"], false, ALL, DEFAULTS);
    expect(useGraphUi.getState().shownTypes?.has("paper")).toBe(false);
    expect(useGraphUi.getState().shownTypes?.has("topic")).toBe(true);
  });
  it("depth filter returns to null when all depths are back", () => {
    const depths = ["listed", "easy", "full", "deep"];
    useGraphUi.getState().toggleDepth("listed", depths);
    expect(useGraphUi.getState().shownDepths?.has("listed")).toBe(false);
    useGraphUi.getState().toggleDepth("listed", depths);
    expect(useGraphUi.getState().shownDepths).toBeNull();
  });
});

describe("sources, rules, labels", () => {
  it("reveals and hides a set of sources together", () => {
    useGraphUi.getState().toggleReveal(["a", "b"]);
    expect([...useGraphUi.getState().revealed]).toEqual(["a", "b"]);
    useGraphUi.getState().toggleReveal(["a", "b"]);
    expect(useGraphUi.getState().revealed.size).toBe(0);
    useGraphUi.getState().toggleReveal(["a"]);
    useGraphUi.getState().toggleReveal(["a", "b"]);
    expect(useGraphUi.getState().revealed.size).toBe(2);
  });
  it("adds, edits and removes rules", () => {
    const s = useGraphUi.getState();
    s.addRule();
    s.patchRule(0, { value: "paper" });
    expect(useGraphUi.getState().rules[0]).toMatchObject({ field: "type", op: "is", value: "paper" });
    useGraphUi.getState().removeRule(0);
    expect(useGraphUi.getState().rules).toEqual([]);
  });
  it("toggles per-type labels and the flyout", () => {
    useGraphUi.getState().toggleTypeLabels("paper");
    expect(useGraphUi.getState().typeLabels.has("paper")).toBe(true);
    useGraphUi.getState().openFlyout("filter");
    useGraphUi.getState().openFlyout("filter");
    expect(useGraphUi.getState().flyout).toBeNull();
  });
  it("reset clears every filter", () => {
    useGraphUi.setState({ search: "x", shownTypes: null, revealed: new Set(["a"]) });
    useGraphUi.getState().resetFilters();
    expect(useGraphUi.getState()).toMatchObject({ search: "", shownTypes: undefined });
  });
});

describe("preferences", () => {
  it("round-trips settings and ignores values of the wrong type", () => {
    savePrefs({ ...DEFAULT_PREFS, nodeSize: 8, colorBy: "depth" });
    expect(loadPrefs()).toMatchObject({ nodeSize: 8, colorBy: "depth" });
    localStorage.setItem("kb-graph-prefs-v2", JSON.stringify({ nodeSize: "big", magnet: false }));
    expect(loadPrefs()).toMatchObject({ nodeSize: DEFAULT_PREFS.nodeSize, magnet: false });
  });
  it("keeps only known lab settings of the right type", () => {
    localStorage.setItem("kb-graph-prefs-v2", JSON.stringify({ lab: { coverage: 20, fade: "slow", bogus: 1 } }));
    const lab = loadPrefs().lab;
    expect(lab.coverage).toBe(20);
    expect(lab.fade).toBe(DEFAULT_PREFS.lab.fade);
    expect("bogus" in lab).toBe(false);
  });
  it("keeps a saved arrangement it knows and falls back to the web for one it does not", () => {
    localStorage.setItem("kb-graph-prefs-v2", JSON.stringify({ arrange: "islands" }));
    expect(loadPrefs().arrange).toBe("islands");
    localStorage.setItem("kb-graph-prefs-v2", JSON.stringify({ arrange: "spiral" }));
    expect(loadPrefs().arrange).toBe("spiral");
    localStorage.setItem("kb-graph-prefs-v2", JSON.stringify({ arrange: "stack" }));
    expect(loadPrefs().arrange).toBe("web");
    localStorage.setItem("kb-graph-prefs-v2", JSON.stringify({ nodeSize: 8 }));
    expect(loadPrefs().arrange).toBe("web");
  });
  it("survives broken storage", () => {
    localStorage.setItem("kb-graph-prefs-v2", "{nope");
    expect(loadPrefs()).toEqual(DEFAULT_PREFS);
  });
  it("saves a changed preference but not view state", () => {
    useGraphUi.getState().set({ nodeSize: 9 });
    expect(JSON.parse(localStorage.getItem("kb-graph-prefs-v2") ?? "{}").nodeSize).toBe(9);
    localStorage.clear();
    useGraphUi.getState().set({ search: "zzz" });
    expect(localStorage.getItem("kb-graph-prefs-v2")).toBeNull();
  });
});

describe("views (user stories)", () => {
  it("applying a view sets its labels, colour, size, layout, types and Aa types", () => {
    useGraphUi.getState().applyStory("questions");
    const s = useGraphUi.getState();
    expect(s.story).toBe("questions");
    expect(s.lab.wOpen).toBe(1.5);
    expect(s.lab.coverage).toBe(14);
    expect(s.lab.minPx).toBe(11); // a view starts from the principles' defaults
    expect([...(s.shownTypes ?? [])].sort()).toEqual(["idea", "question", "topic"]);
    expect([...s.typeLabels].sort()).toEqual(["question", "topic"]);
  });
  it("changing a knob by hand makes the view custom", () => {
    useGraphUi.getState().applyStory("orient");
    useGraphUi.getState().setLab({ coverage: 20 });
    expect(useGraphUi.getState().story).toBe("");
    expect(useGraphUi.getState().lab.coverage).toBe(20);
  });
  it("an unknown view only clears the name", () => {
    useGraphUi.getState().applyStory("nope");
    expect(useGraphUi.getState().story).toBe("");
  });
  it("Citations keeps drawing its cites links through a legend click, and drops them on another view", () => {
    const g = useGraphUi.getState;
    // with the uncited papers drawn as clumps (flag citations-meaning) the view drops its Connected filter
    withFlag("citations-meaning", false, () => g().applyStory("citations"));
    expect(g().quick.connected).toBe(1);
    withFlag("citations-meaning", true, () => g().applyStory("citations"));
    expect(g().quick.connected).toBe(0);
    expect(g().edgeStory).toBe("citations");
    g().toggleKey("Ingest only");
    expect(g().story).toBe("");
    expect(g().edgeStory).toBe("citations");
    g().applyStory("questions");
    expect(g().edgeStory).toBe("");
    g().applyStory("citations");
    g().resetFilters();
    expect(g().edgeStory).toBe("");
  });
});
