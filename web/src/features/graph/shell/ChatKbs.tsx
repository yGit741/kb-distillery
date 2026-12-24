import { useQuery } from "@tanstack/react-query";
import { Database } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDataSource } from "@/api";
import { Button } from "@/components/ui/button";
import { matchesKb } from "@/lib/kbSelection";
import { readJson, writeJson } from "@/features/chat/storage";

const KEY = "kbchat.kbs";
const SEARCH_FROM = 8;

/** The other knowledge bases the chat agent also reads, kept in this browser. */
export function useChatKbs(): [string[], (ids: string[]) => void] {
  const [ids, setIds] = useState<string[]>(() => readJson<string[]>("local", KEY, []));
  return [
    ids,
    (next) => {
      setIds(next);
      writeJson("local", KEY, next);
    },
  ];
}

/**
 * The knowledge bases a question searches: this app's own (always) and any others ticked here. The server ignores an
 * id that no longer loads, and this app's own.
 */
export function ChatKbs({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const ds = useDataSource();
  const [open, setOpen] = useState(false);
  // asked only once the picker opens, or when this browser already ticked some: the panel itself never waits on it
  const list = useQuery({ queryKey: ["kb-list"], queryFn: () => ds.listKbs(), enabled: open || ids.length > 0, staleTime: 60_000 });
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const rows = list.data?.kbs ?? [];
  const others = rows.filter((r) => !r.active && !r.error);
  const picked = ids.filter((id) => others.some((r) => r.id === id));

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => root.current && !root.current.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);

  if (!others.length) return null;
  const shown = rows.filter((r) => !r.error && (r.active || matchesKb({ id: r.id, name: r.name || r.id }, query)));
  const toggle = (id: string) => onChange(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const label = picked.length ? `Searching ${picked.length + 1} knowledge bases` : "Searching this knowledge base only";

  return (
    <div ref={root} className="relative">
      <Button
        variant="ghost"
        size="icon"
        className="relative size-8"
        aria-label="Knowledge bases to search"
        aria-expanded={open}
        title={label}
        onClick={() => setOpen((o) => !o)}
      >
        <Database aria-hidden strokeWidth={1.6} />
        {picked.length > 0 && (
          <span aria-hidden className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-medium leading-4 text-primary-foreground">
            {picked.length + 1}
          </span>
        )}
      </Button>
      {open && (
        <div
          role="dialog"
          aria-label="Knowledge bases to search"
          data-testid="chat-kbs"
          className="absolute left-0 top-full z-50 mt-1 flex max-h-80 w-72 flex-col overflow-hidden rounded-xl border bg-card shadow-[var(--shadow)]"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setOpen(false);
            }
          }}
        >
          <p className="border-b px-3 py-2 text-xs text-muted-foreground">{label}</p>
          {rows.length > SEARCH_FROM && (
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter knowledge bases"
              aria-label="Filter knowledge bases"
              className="border-b bg-transparent px-3 py-1.5 text-[13px] outline-none placeholder:text-muted-foreground"
            />
          )}
          <ul className="overflow-y-auto py-1">
            {shown.map((r) => (
              <li key={r.id}>
                <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-secondary/60 has-[:disabled]:cursor-default">
                  <input type="checkbox" checked={r.active || picked.includes(r.id)} disabled={r.active} onChange={() => toggle(r.id)} />
                  <span className="min-w-0 flex-1 truncate">{r.name || r.id}</span>
                  {r.active && <small className="shrink-0 text-[11px] text-muted-foreground">this app</small>}
                </label>
              </li>
            ))}
          </ul>
          {picked.length > 0 && (
            <button type="button" className="border-t px-3 py-1.5 text-left text-xs text-primary hover:underline" onClick={() => onChange([])}>
              Only this knowledge base
            </button>
          )}
        </div>
      )}
    </div>
  );
}
