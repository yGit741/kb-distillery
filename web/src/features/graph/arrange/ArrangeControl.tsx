import { Link2 } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CornerButton } from "../shell/corners/CornerButton";
import { BUTTON, EDGE } from "../shell/corners/geometry";
import { useGraphUi } from "../store";
import { chooseArrange } from "./choose";
import { ARRANGE_OPTIONS, ARRANGE_REST, type Arrange } from "./layouts";

/** One small picture per arrangement, drawn in the line weight of the other corner icons. */
const GLYPH: Readonly<Record<Arrange, ReactNode>> = {
  web: (
    <>
      <path d="M5 6.5 14.5 4.5M5 6.5 9.5 14.5M14.5 4.5 9.5 14.5M9.5 14.5 16 15.5" />
      <circle cx="5" cy="6.5" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="14.5" cy="4.5" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="9.5" cy="14.5" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="16" cy="15.5" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  islands: (
    <>
      <circle cx="7.5" cy="8" r="4.6" />
      <circle cx="15" cy="13.5" r="3" />
      <circle cx="15.5" cy="5" r="1.9" />
    </>
  ),
  shelves: (
    <>
      <path d="M3 7.5h14M3 12.5h14M3 17.5h14" />
      <path d="M4.5 5h.01M7.5 5h.01M10.5 5h.01M13.5 5h.01M4.5 10h.01M7.5 10h.01M10.5 10h.01M4.5 15h.01M7.5 15h.01" strokeWidth="2.2" />
    </>
  ),
  timeline: (
    <>
      <path d="M2.5 13.5h15M6 12v3M12 12v3" />
      <path d="M4 9.5h.01M8 9.5h.01M9.5 6.5h.01M11 9.5h.01M14 9.5h.01M15.5 6.5h.01M16.5 9.5h.01" strokeWidth="2.2" />
    </>
  ),
  wheel: (
    <>
      <circle cx="10" cy="10" r="7.2" />
      <circle cx="10" cy="10" r="3" />
      <path d="M10 2.8V7M16.2 13.6 12.6 11.5M3.8 13.6 7.4 11.5" />
    </>
  ),
  orbit: (
    <>
      <circle cx="10" cy="10" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="10" cy="10" r="4.4" />
      <circle cx="10" cy="10" r="7.6" strokeDasharray="1.5 2.4" />
      <circle cx="14.4" cy="10" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="6.2" cy="3.4" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
};

export function ArrangeGlyph({ id, className }: { id: Arrange; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={cn("size-5 shrink-0", className)}>
      {GLYPH[id]}
    </svg>
  );
}

/**
 * The arrangement switch, in the canvas's bottom-right corner: a button showing the current arrangement and, on a
 * click, the list of them (a picture, a name and what each one answers). Choosing one is a layout command: the pages
 * glide to their new places. Orbit takes the selected page as its centre at the moment it is chosen (./choose).
 * The list is a menu: the arrow keys, Home and End move through it, and Escape closes it and nothing else.
 */
export function ArrangeControl({
  timeline,
  link,
}: {
  /** whether enough pages carry a date for a timeline */
  timeline: boolean;
  /** a link to the graph as it looks now (arrangement, icon set, look, colours, theme), to send to someone */
  link?: () => string;
}) {
  const arrange = useGraphUi((s) => s.arrange);
  const rest = useGraphUi((s) => s.arrangeRest);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  const copy = async () => {
    if (!link) return;
    let ok = true;
    try {
      await navigator.clipboard.writeText(link());
    } catch {
      // no clipboard here (an insecure origin, or the permission was refused)
      ok = false;
    }
    setCopied(ok ? "yes" : "no");
    window.setTimeout(() => setCopied(""), ok ? 1600 : 3200);
  };
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) opener.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    // Escape closes the open list and stops there: the screen's own Escape (close Details, drop the selection) is
    // for the next press, so this one is taken on its way down
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      opener.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step && e.key !== "Home" && e.key !== "End") return;
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    if (!items.length) return;
    e.preventDefault();
    e.stopPropagation();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length;
    items[next]!.focus();
  };
  const options = ARRANGE_OPTIONS.filter((o) => o.id !== "timeline" || timeline || arrange === "timeline");
  const choose = (id: Arrange) => {
    chooseArrange(id);
    close(true);
  };
  const name = ARRANGE_OPTIONS.find((o) => o.id === arrange)?.label ?? "Web";
  return (
    <div ref={root} className="pointer-events-none absolute z-20" style={{ right: EDGE, bottom: EDGE }} data-tour="graph-arrange">
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label="Arrange the pages"
          onKeyDown={onMenuKey}
          className="pointer-events-auto absolute right-0 w-[19rem] rounded-xl border bg-card p-1.5 shadow-[var(--shadow)]"
          style={{ bottom: BUTTON + 6 }}
        >
          <p className="px-2.5 pb-1 pt-1.5 text-[0.65rem] font-medium uppercase tracking-wider text-muted-foreground">Arrange</p>
          {rest && (
            <p role="note" className="mx-1 mb-1 rounded-lg bg-foreground/[0.05] px-2.5 py-2 text-xs leading-4 text-muted-foreground">
              {ARRANGE_REST[rest]}
            </p>
          )}
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={arrange === o.id}
              onClick={() => choose(o.id)}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                arrange === o.id && "bg-foreground/[0.07]",
              )}
            >
              <ArrangeGlyph id={o.id} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block text-sm font-medium leading-5">{o.label}</span>
                <span className="block text-xs leading-4 text-muted-foreground">{o.hint}</span>
              </span>
            </button>
          ))}
          {link && (
            <>
              <hr className="mx-2.5 my-1" />
              <button
                type="button"
                role="menuitem"
                onClick={copy}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
              >
                <Link2 aria-hidden className="size-5 shrink-0 p-0.5" strokeWidth={1.6} />
                <span className="min-w-0">
                  <span className="block font-medium leading-5" aria-live="polite">
                    {copied === "yes" ? "Link copied" : copied === "no" ? "Could not copy the link" : "Copy a link to this look"}
                  </span>
                  <span className="block text-xs leading-4 text-muted-foreground">
                    {copied === "no" ? "This browser did not allow it. Copy the address bar after choosing a look." : "Opens the graph arranged, coloured and themed as it is now."}
                  </span>
                </span>
              </button>
            </>
          )}
        </div>
      )}
      <CornerButton ref={opener} label={rest ? `Arrange: ${name}, resting in this view` : `Arrange: ${name}`} on={open} aria-haspopup="menu" onClick={() => setOpen((v) => !v)}>
        <ArrangeGlyph id={arrange} className="size-[18px]" />
      </CornerButton>
    </div>
  );
}
