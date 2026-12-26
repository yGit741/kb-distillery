import { Pause, Play, RotateCcw, X } from "lucide-react";
import { useEffect } from "react";
import { cn } from "@/lib/utils";
import { useGrow } from "./grow";

const BUTTON = "grid size-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none";

/**
 * The replay's bar ("Watch it grow"): where the replay stands (the month, the pages so far), pause and go on, start
 * again from the end, and close. It shows only while a replay is on; Escape closes the replay and nothing else.
 */
export function GrowBar({ className }: { className?: string }) {
  const on = useGrow((g) => g.on);
  const playing = useGrow((g) => g.playing);
  const done = useGrow((g) => g.done);
  const shown = useGrow((g) => g.shown);
  const total = useGrow((g) => g.total);
  const moment = useGrow((g) => g.moment);
  useEffect(() => {
    if (!on) return;
    // taken on its way down: the screen's own Escape (close Details, drop the selection) is for the next press
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      useGrow.getState().stop();
    };
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [on]);
  if (!on) return null;
  const part = total ? Math.min(1, shown / total) : 0;
  const verb = done ? "Play again" : playing ? "Pause" : "Play";
  const Icon = done ? RotateCcw : playing ? Pause : Play;
  return (
    <div
      role="group"
      aria-label="Watch it grow"
      data-grow-bar
      className={cn("pointer-events-auto flex w-[min(22rem,calc(100%-1.5rem))] items-center gap-2 rounded-xl border bg-card py-1.5 pl-1.5 pr-1.5 text-xs shadow-[var(--shadow)]", className)}
    >
      <button type="button" className={BUTTON} aria-label={verb} title={verb} onClick={() => useGrow.getState().toggle()}>
        <Icon aria-hidden className="size-4" strokeWidth={1.8} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline justify-between gap-2 leading-4">
          <b className="truncate font-medium">{moment || (done ? "All pages" : "The first page")}</b>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {shown} of {total} pages
          </span>
        </p>
        <div role="progressbar" aria-label="Pages shown" aria-valuemin={0} aria-valuemax={total} aria-valuenow={shown} className="mt-1 h-1 overflow-hidden rounded-full bg-foreground/10">
          <div className="h-full rounded-full bg-primary" style={{ width: `${part * 100}%` }} />
        </div>
      </div>
      <button type="button" className={BUTTON} aria-label="Close the replay" title="Close the replay" onClick={() => useGrow.getState().stop()}>
        <X aria-hidden className="size-4" strokeWidth={1.8} />
      </button>
    </div>
  );
}
