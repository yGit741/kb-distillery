/** Prompt presets (templates from the server) plus the user's per-template edits kept in this browser. */
export interface Prompt {
  id: string;
  title: string;
  description: string;
  text: string;
}
export type Edits = Record<string, string>;

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function parsePrompts(raw: { [key: string]: unknown }[]): Prompt[] {
  return raw
    .map((p) => ({ id: str(p.id), title: str(p.title) || str(p.id), description: str(p.description), text: str(p.text) }))
    .filter((p) => p.id);
}

export const pick = (prompts: Prompt[], id: string): Prompt | undefined => prompts.find((p) => p.id === id) ?? prompts[0];

/** The system prompt that will be sent: the user's edit, else the template. */
export const systemFor = (p: Prompt | undefined, edits: Edits): string => (p ? (edits[p.id] ?? p.text) : "");

export const isCustom = (p: Prompt | undefined, edits: Edits): boolean =>
  !!p && p.id in edits && edits[p.id]!.trim() !== p.text.trim();

/** The mode the chat starts in and falls back to. */
export const DEFAULT_MODE = "query";

/** The slash name of a mode: the first word of its title ("All I know" → `all`). */
export const commandOf = (p: Prompt): string => (p.title.trim().split(/\s+/)[0] ?? p.id).toLowerCase();

const named = (p: Prompt, word: string) => commandOf(p) === word || p.id === word;

/** The modes a bare `/word` (no space yet) could complete to; [] when the text is not one. */
export function modeMatches(prompts: Prompt[], draft: string): Prompt[] {
  const m = /^\/([\w-]*)$/.exec(draft);
  if (!m) return [];
  const w = m[1]!.toLowerCase();
  return prompts.filter((p) => commandOf(p).startsWith(w) || p.id.startsWith(w));
}

/** `/brainstorm how could we…` → that mode for this message only, and the question without the command. */
export function parseModeLine(prompts: Prompt[], text: string): { id: string; text: string } | null {
  const m = /^\/([\w-]+)\s+([\s\S]+)$/.exec(text.trim());
  const p = m ? prompts.find((x) => named(x, m[1]!.toLowerCase())) : undefined;
  return p ? { id: p.id, text: m![2]!.trim() } : null;
}

/** Store an edit, or drop it when the text is back to the template. */
export function setEdit(p: Prompt, edits: Edits, text: string): Edits {
  const next = { ...edits };
  if (text.trim() === p.text.trim()) delete next[p.id];
  else next[p.id] = text;
  return next;
}
