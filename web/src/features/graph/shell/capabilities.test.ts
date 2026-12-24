import { capabilitiesFor, type Capabilities } from "./capabilities";

const READ_ONLY_HALF: (keyof Capabilities)[] = ["readViews", "favoriteMark"];
const NEVER_ON_A_SHARED_SITE: (keyof Capabilities)[] = ["sentences", "llm", "saveViews", "favoriteToggle", "recentSteps", "chat", "ask", "think", "serverSearch", "shape", "exportNotes"];

describe("capabilities table", () => {
  it("the app can do everything", () => {
    expect(Object.values(capabilitiesFor(false)).every(Boolean)).toBe(true);
  });

  it("a shared site reads views and shows the favorite mark, and nothing else", () => {
    const c = capabilitiesFor(true);
    for (const k of READ_ONLY_HALF) expect(c[k]).toBe(true);
    for (const k of NEVER_ON_A_SHARED_SITE) expect(c[k]).toBe(false);
  });

  it("every key is decided in the table (a new capability must be placed on purpose)", () => {
    expect(Object.keys(capabilitiesFor(true)).sort()).toEqual([...READ_ONLY_HALF, ...NEVER_ON_A_SHARED_SITE].sort());
  });
});
