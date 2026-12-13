import { Check, Copy } from "lucide-react";
import { useState } from "react";
import type { ChatMessage } from "@/features/chat/thread";

/** An answer as markdown to paste elsewhere: its page links `[T](slug.md)` become full links to this app's reader. */
export function answerMarkdown(content: string, base = `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/pages/`): string {
  return content.replace(/\]\(\s*([^/:#?()\s]+)\.md(#[^)\s]*)?\s*\)/g, (_m, slug: string, hash = "") => `](${base}${slug}${hash})`);
}

/** A quiet copy control in an answer's footer. */
export function CopyAnswer({ message }: { message: ChatMessage }) {
  const [done, setDone] = useState(false);
  if (message.role !== "assistant" || !message.content.trim()) return null;
  return (
    <button
      type="button"
      aria-label={done ? "Copied" : "Copy answer"}
      title={done ? "Copied" : "Copy answer (markdown)"}
      data-testid="copy-answer"
      className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(answerMarkdown(message.content));
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard blocked: nothing to do */
        }
      }}
    >
      {done ? <Check aria-hidden className="size-3.5" strokeWidth={1.8} /> : <Copy aria-hidden className="size-3.5" strokeWidth={1.6} />}
    </button>
  );
}
