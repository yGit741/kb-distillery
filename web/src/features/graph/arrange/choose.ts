import { useKb } from "@/lib/store";
import { useGraphUi } from "../store";
import type { Arrange } from "./layouts";

/**
 * Choose an arrangement: a layout command, from the corner switch or the Layout panel. Orbit is drawn round the one
 * selected page (the most important page when none, or several, are selected), taken at the moment it is chosen.
 */
export function chooseArrange(id: Arrange): void {
  const selection = useKb.getState().selection;
  useGraphUi.getState().set({ arrange: id, arrangeCentre: id === "orbit" && selection.size === 1 ? [...selection][0]! : null });
}
