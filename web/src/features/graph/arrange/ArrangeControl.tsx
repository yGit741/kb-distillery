import { Dices, ImageDown, Link2, Play, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CornerButton } from "../shell/corners/CornerButton";
import { BUTTON, EDGE } from "../shell/corners/geometry";
import { useGraphUi } from "../store";
import { chooseArrange } from "./choose";
import { ARRANGE_DATED, ARRANGE_OPTIONS, ARRANGE_REST, arrangeKey, arrangeOfKey, type Arrange } from "./layouts";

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
  hubs: (
    <>
      <path d="M10 10V3M10 10l6.7-2.2M10 10l4.1 5.7M10 10l-4.1 5.7M10 10l-6.7-2.2" />
      <path d="M10 3h.01M16.7 7.8h.01M14.1 15.7h.01M5.9 15.7h.01M3.3 7.8h.01" strokeWidth="2.4" />
      <circle cx="10" cy="10" r="2.4" fill="currentColor" stroke="none" />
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
  spiral: (
    <>
      <path d="M10 10a1.5 1.5 0 0 1 3 0a4 4 0 0 1-8 0a6.5 6.5 0 0 1 13 0a7.5 7.5 0 0 1-15 0" />
      <path d="M10 10h.01" strokeWidth="2.4" />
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

/** One thing to do with the graph as it is arranged now, listed under the arrangements. */
interface Action {
  id: string;
  label: string;
  Icon: LucideIcon;
  run: () => void;
  /** stays open to say how it went */
  stay?: boolean;
}

const ITEM = "rounded-lg text-left transition-colors hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none";

/**
 * The arrangement switch, in the canvas's bottom-right corner: a button showing the current arrangement and, on a
 * click, the arrangements (a picture, a name, what each one answers and its number key) and, under them, what else
 * the graph can do as it stands: orbit a page picked at random, replay the library in the order it was read, save a
 * picture, copy a link to this look. Choosing an arrangement is a layout command: the pages glide to their new
 * places. Orbit takes the selected page as its centre at the moment it is chosen (./choose).
 * The list is a menu in two columns: the arrow keys, Home and End move through it, and Escape closes it and nothing else.
 */
export function ArrangeControl({
  dated,
  link,
  onSurprise,
  onGrow,
  onPicture,
}: {
  /** whether enough pages carry a date: for the timeline, the spiral and the replay */
  dated: boolean;
  /** a link to the graph as it looks now (arrangement, icon set, look, colours, theme), to send to someone */
  link?: () => string;
  /** put a page picked at random in the middle (Orbit) */
  onSurprise?: () => void;
  /** replay the library page by page, in the order it was read */
  onGrow?: () => void;
  /** save the graph as it is drawn now as a picture */
  onPicture?: () => void;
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
  const options = ARRANGE_OPTIONS.filter((o) => !ARRANGE_DATED.has(o.id) || dated || arrange === o.id);
  const choose = (id: Arrange) => {
    chooseArrange(id);
    close(true);
  };
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // an entry's number chooses it, as a click does
    const byKey = e.shiftKey || e.metaKey || e.ctrlKey || e.altKey ? null : arrangeOfKey(e.key);
    if (byKey && options.some((o) => o.id === byKey)) {
      e.preventDefault();
      e.stopPropagation();
      return choose(byKey);
    }
    // two columns: left and right step by one, up and down by a row
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" ? 2 : e.key === "ArrowUp" ? -2 : 0;
    if (!step && e.key !== "Home" && e.key !== "End") return;
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    if (!items.length) return;
    e.preventDefault();
    e.stopPropagation();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : at < 0 ? (step > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, at + step));
    items[next]!.focus();
  };
  const actions: Action[] = [
    ...(onSurprise ? [{ id: "surprise", label: "Surprise me", Icon: Dices, run: onSurprise }] : []),
    ...(onGrow && dated ? [{ id: "grow", label: "Watch it grow", Icon: Play, run: onGrow }] : []),
    ...(onPicture ? [{ id: "picture", label: "Save a picture", Icon: ImageDown, run: onPicture }] : []),
    ...(link ? [{ id: "link", label: copied === "yes" ? "Link copied" : copied === "no" ? "Could not copy" : "Copy a link", Icon: Link2, run: () => void copy(), stay: true }] : []),
  ];
  const name = ARRANGE_OPTIONS.find((o) => o.id === arrange)?.label ?? "Web";
  return (
    <div ref={root} className="pointer-events-none absolute z-20" style={{ right: EDGE, bottom: EDGE }} data-tour="graph-arrange">
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label="Arrange the pages"
          onKeyDown={onMenuKey}
          className="pointer-events-auto absolute right-0 max-h-[calc(100dvh-7rem)] w-[min(30rem,calc(100vw-1.5rem))] overflow-y-auto rounded-xl border bg-card p-1.5 shadow-[var(--shadow)]"
          style={{ bottom: BUTTON + 6 }}
        >
          <p className="px-2.5 pb-1 pt-1.5 text-[0.65rem] font-medium uppercase tracking-wider text-muted-foreground">Arrange</p>
          {rest && (
            <p role="note" className="mx-1 mb-1 rounded-lg bg-foreground/[0.05] px-2.5 py-2 text-xs leading-4 text-muted-foreground">
              {ARRANGE_REST[rest]}
            </p>
          )}
          <div className="grid grid-cols-2 gap-0.5">
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                role="menuitemradio"
                aria-checked={arrange === o.id}
                aria-keyshortcuts={arrangeKey(o.id)}
                onClick={() => choose(o.id)}
                className={cn("flex w-full items-start gap-2.5 px-2.5 py-2", ITEM, arrange === o.id && "bg-foreground/[0.07]")}
              >
                <ArrangeGlyph id={o.id} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium leading-5">{o.label}</span>
                  <span className="block text-xs leading-4 text-muted-foreground">{o.hint}</span>
                </span>
                <kbd aria-hidden className="mt-0.5 hidden min-w-4 rounded border px-1 text-center font-sans text-[0.65rem] leading-4 text-muted-foreground sm:block">
                  {arrangeKey(o.id)}
                </kbd>
              </button>
            ))}
          </div>
          {actions.length > 0 && (
            <>
              <hr className="mx-2.5 my-1.5" />
              <div className="grid grid-cols-2 gap-0.5">
                {actions.map(({ id, label, Icon, run, stay }) => (
                  <button
                    key={id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      if (!stay) close(true);
                      run();
                    }}
                    className={cn("flex w-full items-center gap-2.5 px-2.5 py-2 text-sm font-medium", ITEM)}
                  >
                    <Icon aria-hidden className="size-5 shrink-0 p-0.5" strokeWidth={1.6} />
                    <span className="min-w-0 truncate" aria-live={stay ? "polite" : undefined}>
                      {label}
                    </span>
                  </button>
                ))}
              </div>
              {copied === "no" && (
                <p role="status" className="mx-1 mt-1 rounded-lg bg-foreground/[0.05] px-2.5 py-2 text-xs leading-4 text-muted-foreground">
                  This browser did not allow the copy. Copy the address bar after choosing a look.
                </p>
              )}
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
