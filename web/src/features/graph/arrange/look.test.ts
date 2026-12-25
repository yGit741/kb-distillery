import { resetAllVariants, savedVariant } from "@/components/variants";
import { useTheme } from "@/theme/theme";
import { useGraphUi } from "../store";
import { applyLook, currentLook, lookText, parseLook } from "./look";

beforeEach(() => {
  resetAllVariants();
  useGraphUi.setState({ arrange: "web", arrangeCentre: null });
  useTheme.getState().set("light");
});

describe("a look as a link's words", () => {
  it("reads each word as the one part it names, in any order and any case", () => {
    expect(parseLook("islands.pictograms.glow.field.dark")).toEqual({ arrange: "islands", marks: "pictograms", look: "glow", colours: "field", theme: "dark" });
    expect(parseLook("Dark,Glow wheel")).toEqual({ arrange: "wheel", look: "glow", theme: "dark" });
  });

  it("leaves out what the words do not name and ignores words it does not know", () => {
    expect(parseLook("shelves.sparkles")).toEqual({ arrange: "shelves" });
    expect(parseLook("")).toEqual({});
    expect(parseLook(undefined)).toEqual({});
  });

  it("writes a look back as the words that read to the same look", () => {
    const spec = { arrange: "orbit", marks: "badges", look: "outlined", colours: "clear", theme: "light" } as const;
    expect(lookText(spec)).toBe("orbit.badges.outlined.clear.light");
    expect(parseLook(lookText(spec))).toEqual(spec);
    expect(lookText({ theme: "dark" })).toBe("dark");
  });
});

describe("applying a look", () => {
  it("starts from the graph as it always was", () => {
    expect(currentLook()).toEqual({ arrange: "web", marks: "rings", look: "flat", colours: "current", theme: "light" });
  });

  it("puts every named part on screen, and currentLook reads it back", () => {
    useGraphUi.setState({ arrangeCentre: "some-page" });
    applyLook(parseLook("islands.pictograms.glow.field.dark"));
    expect(currentLook()).toEqual({ arrange: "islands", marks: "pictograms", look: "glow", colours: "field", theme: "dark" });
    expect(useGraphUi.getState().arrangeCentre).toBeNull();
    expect(savedVariant("graph-marks")).toBe("pictograms");
    expect(useTheme.getState().theme).toBe("dark");
  });

  it("changes nothing the link does not name", () => {
    applyLook(parseLook("shelves.badges"));
    applyLook(parseLook("dark"));
    expect(currentLook()).toEqual({ arrange: "shelves", marks: "badges", look: "flat", colours: "current", theme: "dark" });
  });
});
