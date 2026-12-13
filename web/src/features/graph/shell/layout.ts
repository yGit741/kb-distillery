
/** Top of the search line inside the graph area. */
export const SHELL_TOP = 13;
/** On the graph the app bar folds away, so the line sits a little lower, under the chevron's 14px row. */
export const SHELL_TOP_FOLDED = 14;
/** Height of the search line (SearchBar's h-11). */
export const SEARCH_LINE_H = 44;

/** Where the search line sits on the graph: under the fold chevron's own row. */
export function useShellTop(): number {
  return SHELL_TOP_FOLDED;
}

/** Width of the left chat panel (flag `spark-chat`); the shell frame starts to its right so nothing overlaps. */
export const SPARK_PANEL_W = 400;

/** Chat sizes (flag `chat-full`): the folded right pane is a rail of this width. */
export const FULL_RAIL_W = 44;
/** Chat list column in the full chat. */
export const FULL_LIST_W = 232;
/** The right pane of the full chat (graph on top, page viewer below): half the width until its edge is dragged. */
export const FULL_PANE_W = "50%";

/** Width of the chat panel's box: the panel size, or the full chat up to the right pane (a rail when folded). */
export function chatPanelWidth(full: boolean, folded: boolean, panelW: number = SPARK_PANEL_W, paneW: number | null = null): string {
  if (!full) return `${panelW}px`;
  return `calc(100% - ${folded ? `${FULL_RAIL_W}px` : paneWidth(paneW)})`;
}

/** The right pane's width in the full chat: dragged by the edge between chat and graph, else the default share. */
export function paneWidth(paneW: number | null): string {
  // clamped where it is read too: a width saved on a wider window still leaves the chat its 480px
  return paneW ? `min(${paneW}px, calc(100% - 480px))` : FULL_PANE_W;
}

/** The search line's room: its own width, centred in the graph area. */
const ROW = "min(640px, calc(100% - 9rem))";
/** The search line's left edge and width (CSS lengths in the graph area). */
export const LINE_BOX = { left: `calc(50% - ${ROW} / 2)`, width: ROW } as const;
