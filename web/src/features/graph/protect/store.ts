import { create } from "zustand";
import { capabilities } from "../shell/capabilities";
import { IS_SHARE } from "@/share/env";
import { useShellStore } from "../shell/shellStore";

/**
 * Protected pages: `structure | content` per page in the kb's meta/protect.json, read and set through `/api/protect` (one
 * knowledge step per change). `structure`: deleting, renaming, merging or splitting the page needs the owner's accept;
 * `content`: every change does. The store loads the levels with the graph and sets one at once; a refusal puts the
 * page back with one quiet notice.
 */
export type ProtectLevel = "structure" | "content";
export type ProtectFetch = typeof fetch;

/** The order the lock steps through on each click. */
export const NEXT_LEVEL: Record<"none" | ProtectLevel, "none" | ProtectLevel> = { none: "structure", structure: "content", content: "none" };

interface ProtectState {
  levels: Readonly<Record<string, ProtectLevel>>;
  load: (kb?: string, f?: ProtectFetch) => Promise<void>;
  /** Set one page's level ("none" lifts it): optimistic, reverted on error. Does nothing on the share build. */
  set: (slug: string, level: "none" | ProtectLevel, f?: ProtectFetch) => Promise<void>;
}

export const PROTECT_ERROR = "Could not change that page's protection.";

const isLevel = (v: unknown): v is ProtectLevel => v === "structure" || v === "content";
const clean = (pages: unknown): Record<string, ProtectLevel> =>
  Object.fromEntries(Object.entries((pages as Record<string, unknown>) ?? {}).filter((e): e is [string, ProtectLevel] => isLevel(e[1])));
const url = (kb?: string) => `/api/protect${kb ? `?kb=${encodeURIComponent(kb)}` : ""}`;
let loadSeq = 0;

export const useProtect = create<ProtectState>((set, get) => ({
  levels: {},
  load: async (kb, f = (...a) => fetch(...a)) => {
    const seq = ++loadSeq;
    if (IS_SHARE) return set({ levels: clean(globalThis.KB_EMBEDDED?.protected) });
    try {
      const res = await f(url(kb), { headers: { Accept: "application/json" }, cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { pages?: unknown };
      if (seq === loadSeq) set({ levels: clean(body.pages) });
    } catch {
      if (seq === loadSeq) set({ levels: {} });
    }
  },
  set: async (slug, level, f = (...a) => fetch(...a)) => {
    if (!capabilities().favoriteToggle) return;
    const before = get().levels[slug];
    const put = (l: ProtectLevel | undefined) => {
      const next = { ...get().levels };
      if (l) next[slug] = l;
      else delete next[slug];
      set({ levels: next });
    };
    put(level === "none" ? undefined : level);
    try {
      const res = await f("/api/protect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, level }) });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      put(before);
      useShellStore.getState().say(PROTECT_ERROR);
    }
  },
}));
