import { savedVariant, setVariant } from "@/components/variants";
import { useTheme } from "@/theme/theme";
import { LOOK_VARIANT, LOOKS, MARK_SET_VARIANT, MARK_SETS, type Look, type MarkSet } from "../encoding/markSets";
import { useGraphUi } from "../store";
import { AREA_SET_IDS, type AreaSet } from "../style";
import { ARRANGE_IDS, type Arrange } from "./layouts";

const THEMES = ["light", "dark"] as const;
const AREA_VARIANT = "area-colours";

/**
 * How the graph looks, as one short word list a link can carry (`?look=islands.pictograms.glow.dark`): the
 * arrangement, the icon set, the look, the colour set and the theme. Every word belongs to one of them only, so the
 * order does not matter and a word may be left out (that part stays as the viewer has it).
 */
export interface LookSpec {
  arrange?: Arrange;
  marks?: MarkSet;
  look?: Look;
  colours?: AreaSet;
  theme?: (typeof THEMES)[number];
}

const has = <T extends string>(list: readonly T[], w: string): w is T => (list as readonly string[]).includes(w);

export function parseLook(text: string | undefined | null): LookSpec {
  const out: LookSpec = {};
  for (const w of (text ?? "").toLowerCase().split(/[.,\s]+/).filter(Boolean)) {
    if (has(ARRANGE_IDS, w)) out.arrange = w;
    else if (has(MARK_SETS, w)) out.marks = w;
    else if (has(LOOKS, w)) out.look = w;
    else if (has(AREA_SET_IDS, w)) out.colours = w;
    else if (has(THEMES, w)) out.theme = w;
  }
  return out;
}

export const lookText = (s: LookSpec): string => [s.arrange, s.marks, s.look, s.colours, s.theme].filter(Boolean).join(".");

const saved = <T extends string>(component: string, list: readonly T[], fallback: T): T => {
  const v = savedVariant(component);
  return v && has(list, v) ? v : fallback;
};

/** The look on screen now. */
export function currentLook(): Required<LookSpec> {
  return {
    arrange: useGraphUi.getState().arrange,
    marks: saved(MARK_SET_VARIANT, MARK_SETS, "rings"),
    look: saved(LOOK_VARIANT, LOOKS, "flat"),
    colours: saved(AREA_VARIANT, AREA_SET_IDS, "current"),
    theme: useTheme.getState().theme === "dark" ? "dark" : "light",
  };
}

/** Put a look on screen (a link's `look`): each part it names, and nothing else. */
export function applyLook(s: LookSpec): void {
  if (s.arrange && s.arrange !== useGraphUi.getState().arrange) useGraphUi.getState().set({ arrange: s.arrange, arrangeCentre: null });
  if (s.marks && s.marks !== saved(MARK_SET_VARIANT, MARK_SETS, "rings")) setVariant(MARK_SET_VARIANT, s.marks);
  if (s.look && s.look !== saved(LOOK_VARIANT, LOOKS, "flat")) setVariant(LOOK_VARIANT, s.look);
  if (s.colours && s.colours !== saved(AREA_VARIANT, AREA_SET_IDS, "current")) setVariant(AREA_VARIANT, s.colours);
  if (s.theme && s.theme !== useTheme.getState().theme) useTheme.getState().set(s.theme);
}
