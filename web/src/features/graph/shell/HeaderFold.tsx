import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useHeaderFold } from "@/app/headerFold";
import { cn } from "@/lib/utils";

const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The chevron at the top edge of the window, centred above the graph's search line. Folded, it points down and opens
 * the app bar (a 200 ms slide, none under reduced motion); open, it points up and folds the bar again.
 */
export function HeaderFold() {
  const setMounted = useHeaderFold((s) => s.setMounted);
  // the bar folds only while this chevron is on screen, so every other state and route keeps its bar
  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, [setMounted]);
  const folded = useHeaderFold((s) => s.folded);
  const toggle = useHeaderFold((s) => s.toggle);
  const label = folded ? "Show the app bar" : "Hide the app bar";
  const strip = useRef<HTMLDivElement>(null);
  // a plain chevron pinned to the window's top edge, centred on the search line, folded or open, so a second press on
  // the same spot undoes the first. Open, it sits in the bar's top 14px, over the nav's top edge where the nav reaches the middle.
  const at = usePinnedX(strip);
  return (
    <div ref={strip} data-testid="header-fold" data-folded={folded || undefined} data-pinned="" className="pointer-events-none absolute inset-x-0 top-0 h-0">
      {at !== null &&
        createPortal(
          <button
            type="button"
            data-testid="header-fold-button"
            aria-label={label}
            title={label}
            aria-expanded={!folded}
            onClick={toggle}
            className={cn(
              "fixed top-0 z-[45] flex h-3.5 w-9 -translate-x-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground motion-reduce:transition-none",
              RING,
            )}
            style={{ left: at }}
          >
            <ChevronDown aria-hidden className={cn("size-[14px] transition-transform duration-200 motion-reduce:transition-none", !folded && "rotate-180")} strokeWidth={1.6} />
          </button>,
          document.body,
        )}
    </div>
  );
}

/** The pinned chevron's x in the window, the same folded or open: over the search line's centre. */
function usePinnedX(strip: RefObject<HTMLDivElement | null>): number | null {
  const [x, setX] = useState<number | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const line = strip.current?.parentElement?.querySelector<HTMLElement>("[data-testid=graph-shell]")?.getBoundingClientRect();
      setX(Math.round(line && line.width ? line.left + line.width / 2 : window.innerWidth / 2));
    };
    measure();
    window.addEventListener("resize", measure);
    // the line can mount after this strip, and change width as panels open: follow it
    const t = window.setTimeout(measure, 300);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    const line = strip.current?.parentElement?.querySelector<HTMLElement>("[data-testid=graph-shell]");
    if (ro && line) ro.observe(line);
    if (ro && strip.current?.parentElement) ro.observe(strip.current.parentElement);
    return () => {
      window.removeEventListener("resize", measure);
      window.clearTimeout(t);
      ro?.disconnect();
    };
  }, [strip]);
  return x;
}
