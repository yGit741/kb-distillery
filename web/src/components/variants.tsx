import { useCallback, useSyncExternalStore } from "react";

/** One choice of a component that has several designs to try. `hint` is the one-line reason to pick it. */
export interface VariantOption {
  id: string;
  label: string;
  hint: string;
}

export interface VariantSpec {
  label: string;
  options: readonly VariantOption[];
  default: string;
}

/**
 * Every component that ships more than one design registers here; the chooser panel reads this list.
 * The choice is per browser, saved under `kbd.variants.<component>`.
 */
export const VARIANTS: Record<string, VariantSpec> = {
  "corner-pin": {
    label: "Pin line weight",
    default: "normal",
    options: [
      { id: "normal", label: "Normal", hint: "The pin drawn with the same line as the brain, the spark and the theme icon." },
      { id: "bolder", label: "Bolder", hint: "A heavier line, so the pin holding the pile reads first among the four corners." },
    ],
  },
  "page-sources": {
    label: "Sources on a page",
    default: "footer",
    options: [
      { id: "footer", label: "Footer", hint: "A quiet Sources section after the page text; nothing moves while reading." },
      { id: "side-tab", label: "Side tab", hint: "A thin tab on the right edge that slides a panel over the page." },
      { id: "hover-marks", label: "Hover marks", hint: "A count in the header with a popover, plus a faint dot beside each section that cites a source." },
    ],
  },
  "proposal-inbox": {
    label: "Proposal inbox",
    default: "by-class",
    options: [
      { id: "by-class", label: "By kind", hint: "Sections by what changed, claims first and typos last, so the risky ones are read first." },
      { id: "by-page", label: "By page", hint: "One section per page with its proposals inside; a proposal on three pages shows under each." },
      { id: "timeline", label: "Timeline", hint: "One flat list, newest first, with a chip per kind of change." },
    ],
  },
  "page-history-entry": {
    label: "Page history entry",
    default: "header",
    options: [
      { id: "header", label: "Header", hint: "A clock in the page header opens a right panel listing the versions, newest first." },
      { id: "timeline", label: "Timeline", hint: "A thin strip of dots under the title, one per version; hover reads it, click picks it." },
    ],
  },
  "proposal-diff": {
    label: "Proposal diff",
    default: "inline",
    options: [
      { id: "inline", label: "Inline", hint: "The page as it reads, changed words marked in place, controls in the right margin." },
      { id: "side-by-side", label: "Side by side", hint: "Before and after in two columns per block; unchanged paragraphs fold to one line." },
      { id: "reading", label: "Reading", hint: "The finished page, clean; a thin bar in the gutter opens a note with the old text and the controls." },
    ],
  },
  "restructure-entry": {
    label: "Restructure entry",
    default: "menu",
    options: [
      { id: "menu", label: "Menu", hint: "A quiet Restructure button in the page header opens a small menu: Merge into, Split, Extract." },
      { id: "command", label: "Commands", hint: "No button; type /merge @page, /split or /extract in the page chat, with the same @ picker." },
    ],
  },
  "ingest-layout": {
    label: "Ingest layout",
    default: "single",
    options: [
      { id: "single", label: "Single page", hint: "Drop zone, how deeply to read it, and the job card stacked on one page; everything stays in view." },
      { id: "wizard", label: "Wizard", hint: "Three steps shown one at a time: pick the source, say what it is, watch it progress." },
    ],
  },
  "page-flag-mark": {
    label: "Flagged span on a page",
    default: "tint",
    options: [
      { id: "underline", label: "Underline", hint: "A soft wavy underline in the warning hue under the flagged words; the note shows on hover." },
      { id: "margin", label: "Margin", hint: "A small flag in the left margin of the block; the text stays untouched and the note opens from the marker." },
      { id: "tint", label: "Tint", hint: "A light warm background on the flagged words; the note shows on hover." },
    ],
  },
  "page-chat-entry": {
    label: "Page chat entry",
    default: "selection",
    options: [
      { id: "selection", label: "Selection", hint: "Nothing shows until you select text; a small Edit toolbar appears there, plus an Edit button in the page header." },
      { id: "bubble", label: "Bubble", hint: "A soft floating button bottom-right that opens the chat as a right drawer." },
      { id: "gutter", label: "Gutter", hint: "A thin icon in the right margin of the block under the pointer; click to ask about that block." },
      { id: "command", label: "Command bar", hint: "/ or Cmd+K on a page opens a bar to ask, mention a page or open the chat; a hint in the header." },
      { id: "rail", label: "Rail", hint: "A collapsed Discuss rail on the right edge that expands into the chat and remembers if it was open." },
    ],
  },
  "graph-marks": {
    label: "Icon set on the graph",
    default: "rings",
    options: [
      { id: "rings", label: "Rings", hint: "Sources solid, concepts a ring with one small symbol inside: the graph as it has always been." },
      { id: "pictograms", label: "Pictograms", hint: "The same rings with a picture inside: a bulb for an idea, a box for a named thing, a sigma for a math tool." },
      { id: "shapes", label: "Shapes", hint: "A solid silhouette per type (circle, diamond, square, triangle): the type reads at any size, the canvas is bolder." },
      { id: "badges", label: "Badges", hint: "Every page a solid disc; its picture appears in white once it is big enough. The calmest overview, the type reads only up close." },
    ],
  },
  "graph-look": {
    label: "Look of the graph",
    default: "flat",
    options: [
      { id: "flat", label: "Flat", hint: "Marks straight on the ground, as today." },
      { id: "outlined", label: "Outlined", hint: "Each mark on a thin rim of the ground, so pages that touch stay apart and links stop short of them." },
      { id: "glow", label: "Glow", hint: "Each mark on a soft light of its own colour: themes read as clouds of colour, strongest on the dark ground." },
    ],
  },
  "area-colours": {
    label: "Area colours on the graph",
    default: "current",
    options: [
      { id: "current", label: "Current", hint: "ColorBrewer Paired: twelve hues in strong and pale pairs, as the graph has them today." },
      { id: "field", label: "Field", hint: "Eight calm, soft hues tuned for the warm paper and the graphite ground; the rest are Other areas." },
      { id: "clear", label: "Clear", hint: "Eight crisp, saturated hues that pass the contrast checks on paper; the rest are Other areas." },
    ],
  },
};

const PREFIX = "kbd.variants.";
const listeners = new Set<() => void>();

function read(component: string): string | null {
  try {
    return localStorage.getItem(PREFIX + component);
  } catch {
    return null;
  }
}

/** The saved variant id of `component`, or `fallback` when none is saved or the saved id is no longer an option. */
export function getVariant(component: string, options: readonly string[], fallback: string): string {
  const v = read(component);
  return v && options.includes(v) ? v : fallback;
}

export function setVariant(component: string, id: string): void {
  try {
    localStorage.setItem(PREFIX + component, id);
  } catch {
    /* private window or blocked storage: the choice lasts until reload */
  }
  memory.set(component, id);
  listeners.forEach((l) => l());
}

const memory = new Map<string, string>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", fn);
  };
};

/** Call `fn` whenever any choice changes (here or in another tab); returns the unsubscribe. For code outside React. */
export const onVariantChange = (fn: () => void): (() => void) => subscribe(fn);

/** `[variant, setVariant]` for a component: `useVariant("page-sources", ["footer", "side-tab"], "footer")`. */
export function useVariant(component: string, options: readonly string[], fallback: string): [string, (id: string) => void] {
  const snap = () => {
    const saved = read(component) ?? memory.get(component) ?? null;
    return saved && options.includes(saved) ? saved : fallback;
  };
  const value = useSyncExternalStore(subscribe, snap, () => fallback);
  const set = useCallback((id: string) => setVariant(component, id), [component]);
  return [value, set];
}

/** The id saved for `component` in this browser, or null when it follows the default. */
export function savedVariant(component: string): string | null {
  return read(component) ?? memory.get(component) ?? null;
}

/** Forget the choice of `component`: it follows its registry default again (every open screen re-renders). */
export function resetVariant(component: string): void {
  try {
    localStorage.removeItem(PREFIX + component);
  } catch {
    /* blocked storage: nothing was saved there */
  }
  memory.delete(component);
  listeners.forEach((l) => l());
}

export function resetAllVariants(): void {
  Object.keys(VARIANTS).forEach(resetVariant);
}

/** The current choices as plain lines an agent can read, e.g. `page-sources: side-tab (default footer)`. */
export function variantChoicesText(): string {
  return Object.entries(VARIANTS)
    .map(([c, spec]) => {
      const now = getVariant(c, spec.options.map((o) => o.id), spec.default);
      return `${c}: ${now}${now === spec.default ? " (default)" : ` (default ${spec.default})`}`;
    })
    .join("\n");
}

/** `variantChoicesText()` that re-renders the caller whenever any choice changes. */
export function useVariantChoicesText(): string {
  return useSyncExternalStore(subscribe, variantChoicesText, variantChoicesText);
}
