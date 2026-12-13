import { create } from "zustand";
import { DEFAULT_THRESHOLD, foreignId, type NearFile, type NearRef, type NearView } from "./model";

/**
 * Neighbour knowledge bases on the graph. The graph screen sets `home` (the near file of the knowledge base on the
 * graph: the server's own, or the one being viewed; null: the feature is off, nothing below shows); the node menu,
 * the panel and a double click on a neighbour page write the rest.
 */
interface NearState extends NearView {
  home: NearFile | null;
  /** the panel is unfolded */
  panel: boolean;
  /** the page of this knowledge base whose closest pages elsewhere are listed in the panel */
  listFor: string | null;
  setHome: (home: NearFile | null) => void;
  setPanel: (open: boolean) => void;
  /** list a page's closest pages in other knowledge bases (the node menu) */
  openList: (id: string) => void;
  /** draw a page's neighbours on the graph */
  show: (id: string) => void;
  /** open up a neighbour page: its own neighbours join the graph */
  expand: (ref: NearRef) => void;
  setGlobal: (on: boolean) => void;
  setThreshold: (t: number) => void;
  /** take every neighbour page off the graph */
  clear: () => void;
}

const fresh: NearView = { threshold: DEFAULT_THRESHOLD, global: false, seeds: [], expanded: [] };

export const useNear = create<NearState>((set) => ({
  ...fresh,
  home: null,
  panel: false,
  listFor: null,
  setHome: (home) => set((s) => (s.home === home ? s : home && s.home?.kb === home.kb ? { home } : { ...fresh, home, panel: false, listFor: null })),
  setPanel: (panel) => set(panel ? { panel } : { panel, listFor: null }),
  openList: (id) => set({ listFor: id, panel: true }),
  show: (id) => set((s) => ({ seeds: s.seeds.includes(id) ? s.seeds : [...s.seeds, id], panel: true })),
  expand: (ref) =>
    set((s) => {
      const id = foreignId(ref.kb, ref.slug);
      return s.expanded.some((e) => foreignId(e.kb, e.slug) === id) ? s : { expanded: [...s.expanded, ref] };
    }),
  setGlobal: (global) => set({ global, panel: true }),
  setThreshold: (threshold) => set({ threshold }),
  clear: () => set({ ...fresh, listFor: null }),
}));

/** Neighbour pages are on the graph (or will be, once their file is loaded). */
export const nearActive = (s: Pick<NearState, "home" | "global" | "seeds" | "expanded">): boolean =>
  !!s.home && (s.global || s.seeds.length > 0 || s.expanded.length > 0);

/** `?near=0.8` on the graph link: the global view at that similarity (`?near=1`, or anything else: the default). */
export function thresholdParam(raw: string | undefined): number | null {
  if (raw === undefined || raw === "") return null;
  const t = Number(raw);
  return Number.isFinite(t) && t > 0 && t < 1 ? t : DEFAULT_THRESHOLD;
}
