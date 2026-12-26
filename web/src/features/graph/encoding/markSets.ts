import { onVariantChange, savedVariant } from "@/components/variants";
import { isConceptSymbol, symbolPath, type NodeMark } from "./spec";

/**
 * Icon sets: other drawings of the same marks, chosen per browser (variant `graph-marks`, System → Variants).
 * `rings` is the graph as it always was; the others redraw the concept marks from paths in a unit box (radius 1 round
 * the origin), which the canvas (`drawMark`) and the SVG (`NodeMarkSvg`) both read, so the two never drift.
 */
export const MARK_SETS = ["rings", "pictograms", "shapes", "badges"] as const;
export type MarkSet = (typeof MARK_SETS)[number];
export const MARK_SET_VARIANT = "graph-marks";

/** How the marks sit on the ground (variant `graph-look`): flat, each on a rim of the ground, or on a soft glow of its colour. */
export const LOOKS = ["flat", "outlined", "glow"] as const;
export type Look = (typeof LOOKS)[number];
export const LOOK_VARIANT = "graph-look";

const pick = <T extends string>(component: string, options: readonly T[], fallback: T): T => {
  const v = savedVariant(component);
  return v && (options as readonly string[]).includes(v) ? (v as T) : fallback;
};
let set: MarkSet | null = null;
let look: Look = "flat";
function sync() {
  set = pick(MARK_SET_VARIANT, MARK_SETS, "rings");
  look = pick(LOOK_VARIANT, LOOKS, "flat");
}
function ready() {
  if (set !== null) return;
  sync();
  if (typeof window !== "undefined") onVariantChange(sync);
}
/** The icon set on screen: read once, then kept in step with the chooser (a canvas reads it for every node of every frame). */
export function markSet(): MarkSet {
  ready();
  return set!;
}
export function graphLook(): Look {
  ready();
  return look;
}

/** A mark drawn from paths in the unit box. */
export interface MarkArt {
  /** the silhouette */
  body: string;
  /** solid in the page's colour; else hollow: the ground inside a stroke of the colour */
  solid: boolean;
  /** a solid silhouette's corners are rounded by a stroke this wide, in its own colour */
  round?: number;
  /** the picture inside: the page's colour on a hollow body, the ground's on a solid one */
  inner?: { d: string; fill?: boolean; stroke?: number; /** only when the mark is big enough on screen to read it */ detail?: boolean };
  /** how far the silhouette reaches beyond radius 1 (its corners): icons shrink by it to fill the same square */
  reach: number;
}

const f = (v: number) => v.toFixed(3).replace(/\.?0+$/, "");
const poly = (n: number, R: number, rot = -Math.PI / 2): string =>
  `M${Array.from({ length: n }, (_, i) => `${f(R * Math.cos(rot + (2 * Math.PI * i) / n))} ${f(R * Math.sin(rot + (2 * Math.PI * i) / n))}`).join("L")}Z`;

const CIRCLE = "M-1 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0Z";
/** A light bulb: an idea. */
const BULB = "M-.22.3v-.14a.42.42 0 1 1 .44 0v.14zM-.15.56h.3";
/** A box seen from its corner: a named thing (a model, a dataset, a benchmark). */
const BOX = "M0-.6.52-.3V.3L0 .6-.52.3V-.3ZM0 0V.6M0 0 .52-.3M0 0-.52-.3";
/** A capital sigma: a tool of mathematics. */
const SIGMA = "M.36-.5H-.36L.1 0-.36.5H.36";
const QUERY = "M-.24-.26a.25.25 0 1 1 .4.2c-.12.09-.16.16-.16.3M0 .54v.01";
const LINES = "M-.42-.36h.84M-.42 0h.84M-.42.36h.84";

/** Types that name a thing, and types that name a piece of mathematics: each has its own picture. */
const THING: ReadonlySet<string> = new Set(["resource", "model", "dataset", "benchmark", "tool", "library"]);
const MATH: ReadonlySet<string> = new Set(["math-tool", "math", "theorem", "formula", "definition"]);

const SOLID_SHAPE: Readonly<Partial<Record<NodeMark, { body: string; reach: number }>>> = {
  idea: { body: poly(4, 1.08), reach: 1.18 },
  equals: { body: "M-.76-.76H.76V.76H-.76Z", reach: 1.02 },
  plus: { body: poly(3, 1.16), reach: 1.26 },
  triangle: { body: poly(6, 1.02, 0), reach: 1.12 },
  diamond: { body: poly(5, 1.06), reach: 1.16 },
};

const cache = new Map<string, MarkArt | null>();

/**
 * The drawing of a mark in an icon set, or null where the set keeps the classic drawing (every mark in `rings`;
 * sources, people, collections and artifact marks in every set). `type` picks the pictures that belong to a type
 * and not to a mark (a resource's box, a math tool's sigma).
 */
export function markArt(which: MarkSet, mark: NodeMark, type = ""): MarkArt | null {
  if (which === "rings" || mark === "source" || mark === "person" || mark === "collection" || mark === "repo" || mark === "ring" || mark === "dot") return null;
  const key = `${which}|${mark}|${type}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const picture = THING.has(type) ? BOX : MATH.has(type) ? SIGMA : mark === "idea" ? BULB : null;
  let art: MarkArt | null = null;
  if (which === "pictograms") {
    art = picture ? { body: CIRCLE, solid: false, inner: { d: picture, stroke: 0.14 }, reach: 1 } : null;
  } else if (which === "badges") {
    const sym = isConceptSymbol(mark) ? symbolPath(mark, 0, 0, 1) : null;
    const d = picture ?? (mark === "question" ? QUERY : mark === "topic" ? LINES : sym?.d ?? null);
    art = d ? { body: CIRCLE, solid: true, inner: { d, fill: !picture && !!sym?.fill, stroke: 0.15, detail: true }, reach: 1 } : null;
  } else {
    const shape = SOLID_SHAPE[mark];
    art = shape ? { body: shape.body, solid: true, round: 0.2, reach: shape.reach } : null;
  }
  cache.set(key, art);
  return art;
}
