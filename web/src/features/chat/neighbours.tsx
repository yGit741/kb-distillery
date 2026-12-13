import { useEffect } from "react";
import { create } from "zustand";
import { useFlag } from "@/flags/useFlag";
import { useApiQuery } from "@/lib/useApiQuery";

const KEY = "kb-chat-neighbours";
const stored = (): boolean => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};

/** "Include neighbour KBs" for the chat: the agent may also read the closest pages of the other knowledge bases. */
export const useChatNeighbours = create<{ on: boolean; available: boolean; set: (on: boolean) => void }>((set) => ({
  on: stored(),
  available: false,
  set: (on) => {
    try {
      localStorage.setItem(KEY, on ? "1" : "0");
    } catch {
      // private mode: the choice lasts for this page load
    }
    set({ on });
  },
}));

/** What the chat request carries (spread into its body): nothing unless the box is ticked and neighbours exist. */
export const neighboursRequest = (scope?: string): { neighbours?: true } => {
  const s = useChatNeighbours.getState();
  return s.on && s.available && !scope ? { neighbours: true } : {};
};

/** The checkbox under the composer. Renders nothing when this knowledge base has no neighbours (no page vectors). */
export function NeighbourCheck({ scoped }: { scoped?: boolean }) {
  const flag = useFlag("graph.all-kbs");
  const q = useApiQuery(["near-kbs"], (d) => d.getNeighbours({ pages: false }), { staleTime: 300_000, retry: false, enabled: flag });
  const kbs = q.data ? Object.keys(q.data.kbs).length : 0;
  const available = flag && kbs > 0;
  const on = useChatNeighbours((s) => s.on);
  useEffect(() => {
    useChatNeighbours.setState({ available });
  }, [available]);
  if (!available) return null;
  return (
    <>
      <span aria-hidden className="select-none">
        ·
      </span>
    <label
      className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-1 hover:text-foreground"
      title={scoped ? "A scoped chat stays inside its scope" : `The answer may also draw on the closest pages of the ${kbs} other knowledge base${kbs === 1 ? "" : "s"}, kept apart and cited`}
    >
      <input type="checkbox" data-testid="chat-neighbours" checked={on && !scoped} disabled={scoped} onChange={(e) => useChatNeighbours.getState().set(e.target.checked)} />
      Include neighbour KBs
    </label>
    </>
  );
}
