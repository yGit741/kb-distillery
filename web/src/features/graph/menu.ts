import { flag } from "@/flags";
import { capabilities } from "./shell/capabilities";
import { LINE_COPY } from "./shell/copy";
import { useFavorites } from "./favorites/store";
import type { GNode } from "./types";
import { NEAR_TYPE } from "./near/model";
import { useNear } from "./near/store";

/** What a node-menu action may do. */
export interface MenuContext {
  openReader: (id: string) => void;
  openDetails: (id: string) => void;
  openPage: (id: string) => void;
  /** Draw the concepts this page links to that are not drawn yet (the whole selection when the page is in it). */
  addConcepts?: (id: string) => void;
  /** Draw every source behind this page, of any kind, that is not drawn yet (the whole selection likewise). */
  addSources?: (id: string) => void;
  /** Result and set actions (flag graph-intent); the plain node menu leaves them out. */
  focus?: (id: string) => void;
  showOnly?: (ids: string[], label: string) => void;
  addToView?: (ids: string[], label: string) => void;
  expand?: (ids: string[]) => void;
  /** Read a set beside the graph, first page first, with a stepper. */
  readSet?: (ids: string[]) => void;
  colorSet?: (ids: string[], label: string) => void;
  chat?: (ids: string[]) => void;
  think?: (ids: string[]) => void;
  highlight?: (ids: string[]) => void;
  exportPages?: (ids: string[]) => void;
}

/**
 * The right-click menu on a node. `when` offers an entry at all, `enabled` greys it out with `why`.
 * A new action is one more entry here (or `registerMenuItem` from a tool); the 2-hop citation
 * genealogy lands with the data layer.
 */
export interface MenuItem {
  id: string;
  label: string;
  /** A label that depends on the page (Favorite / Unfavorite); wins over `label`. */
  labelOf?: (n: GNode) => string;
  hint?: string;
  when?: (n: GNode) => boolean;
  /** The context action this entry runs: a menu whose context lacks it leaves the entry out (never a dead entry). */
  needs?: keyof MenuContext;
  enabled?: (n: GNode) => boolean;
  why?: string;
  run: (n: GNode, ctx: MenuContext) => void;
}

/** A page of another knowledge base on the canvas (./near), as the near store needs it. */
const nearRef = (n: GNode) => ({ kb: n.kb ?? "", slug: n.slug ?? n.id, title: n.title || n.id, type: n.properties?.["page type"] ?? "" });

export const MENU_ITEMS: MenuItem[] = [
  { id: "reader", label: "Open in side reader", hint: "double-click", run: (n, c) => c.openReader(n.id) },
  { id: "details", label: "Show details", hint: "links · sources", run: (n, c) => c.openDetails(n.id) },
  { id: "add-concepts", label: "Add its concepts", hint: "linked concepts", needs: "addConcepts", run: (n, c) => c.addConcepts?.(n.id) },
  { id: "add-sources", label: "Add its sources", hint: "of every kind", needs: "addSources", when: (n) => n.layer !== "source", run: (n, c) => c.addSources?.(n.id) },
  { id: "page", label: "Open in Pages", hint: "E", run: (n, c) => c.openPage(n.id) },
  // neighbour knowledge bases (flag graph.all-kbs): offered only when this knowledge base has a near file (./near/store `home`)
  {
    id: "near",
    label: "Closest in other KBs",
    hint: "by meaning",
    when: (n) => !!useNear.getState().home && n.type !== NEAR_TYPE,
    enabled: (n) => !!useNear.getState().home?.pages[n.slug ?? n.id]?.length,
    why: "none close",
    run: (n) => useNear.getState().openList(n.id),
  },
  {
    id: "near-expand",
    label: "Bring its neighbours",
    hint: "first double-click",
    when: (n) => !!useNear.getState().home && n.type === NEAR_TYPE,
    run: (n) => useNear.getState().expand(nearRef(n)),
  },
];

export function registerMenuItem(item: MenuItem, before?: string): void {
  const without = MENU_ITEMS.filter((i) => i.id !== item.id);
  const at = before ? without.findIndex((i) => i.id === before) : -1;
  MENU_ITEMS.length = 0;
  MENU_ITEMS.push(...(at >= 0 ? [...without.slice(0, at), item, ...without.slice(at)] : [...without, item]));
}

export const visibleItems = (n: GNode, items: readonly MenuItem[] = MENU_ITEMS): MenuItem[] =>
  items.filter((i) => !i.when || i.when(n));

const A = LINE_COPY.actions;

/**
 * The action menu: the same one for a search result, a set, the focus and the view (flag graph-intent). The plain
 * node menu above keeps MENU_ITEMS. Export is a slot, greyed out until its feature lands.
 */
export const ACTION_ITEMS: MenuItem[] = [
  { id: "focus", label: A.focus.label, hint: A.focus.hint, run: (n, c) => c.focus?.(n.id) },
  { id: "show", label: A.show.label, hint: A.show.hint, run: (n, c) => c.showOnly?.([n.id], n.title || n.id) },
  { id: "read", label: A.read.label, hint: A.read.hint, run: (n, c) => c.openReader(n.id) },
  { id: "expand", label: A.expand.label, hint: A.expand.hint, run: (n, c) => c.expand?.([n.id]) },
  {
    id: "favorite",
    label: A.favorite.label,
    labelOf: (n) => (useFavorites.getState().isFavorite(n.id) ? A.favorite.unlabel : A.favorite.label),
    hint: A.favorite.hint,
    // the share build is read-only: no toggle there
    when: () => capabilities().favoriteToggle,
    run: (n) => void useFavorites.getState().toggle(n.id),
  },
  { id: "chat", label: A.chat.label, hint: A.chat.hint, when: () => capabilities().chat, run: (n, c) => c.chat?.([n.id]) },
  { id: "think", label: A.think.label, hint: A.think.hint, when: () => capabilities().think, run: (n, c) => c.think?.([n.id]) },
  { id: "export", label: A.export.label, hint: A.export.hint, enabled: () => flag("graph-intent"), why: A.export.why, run: (n, c) => c.exportPages?.([n.id]) },
];

/** The same menu for a set of pages: the actions act on all of them. */
export const setActionItems = (ids: string[], label: string): MenuItem[] => [
  { id: "highlight", label: A.highlight.label, hint: A.highlight.hint, run: (_n, c) => c.highlight?.(ids) },
  { id: "show", label: A.showSet.label, hint: A.showSet.hint, run: (_n, c) => c.showOnly?.(ids, label) },
  { id: "read", label: A.readSet.label, hint: A.readSet.hint, run: (n, c) => (c.readSet ? c.readSet(ids) : c.openReader(ids[0] ?? n.id)) },
  { id: "expand", label: A.expand.label, hint: A.expand.hint, run: (_n, c) => c.expand?.(ids) },
  { id: "think", label: A.think.label, hint: A.think.hint, when: () => capabilities().think, run: (_n, c) => c.think?.(ids) },
  { id: "add", label: A.addToView.label, hint: A.addToView.hint, run: (_n, c) => c.addToView?.(ids, label) },
  { id: "color", label: A.color.label, hint: A.color.hint, run: (_n, c) => c.colorSet?.(ids, label) },
  { id: "chat", label: A.chatSet.label, hint: A.chatSet.hint, when: () => capabilities().chat, run: (_n, c) => c.chat?.(ids) },
  { id: "export", label: A.export.label, hint: A.export.hint, enabled: () => flag("graph-intent"), why: A.export.why, run: (_n, c) => c.exportPages?.(ids) },
];
