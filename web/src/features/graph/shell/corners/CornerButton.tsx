import { Pin } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useVariant } from "@/components/variants";
import { cn } from "@/lib/utils";
import { BUTTON } from "./geometry";

const PIN_WEIGHTS = ["normal", "bolder"] as const;

/** The line pin, tilted, in the set the other corners use; its weight is a variant. 18px. */
export function LinePin() {
  const [weight] = useVariant("corner-pin", PIN_WEIGHTS, "normal");
  return <Pin aria-hidden data-icon="pin" className="size-[18px] rotate-45" strokeWidth={weight === "bolder" ? 2.2 : 1.6} />;
}

/** Three small dots: the "..." beside a corner button (round-capped strokes, so they match the icons' line ends). */
export function Dots() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
      <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
    </svg>
  );
}

const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  label: string;
  on?: boolean;
  children: ReactNode;
}

/** A corner button: a raised disc that looks the same open and closed (what it opened shows the state). */
export const CornerButton = forwardRef<HTMLButtonElement, Props>(function CornerButton({ label, on, className, style, children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      aria-expanded={on}
      data-disc
      className={cn("group pointer-events-auto relative isolate grid place-items-center rounded-full text-foreground", RING, className)}
      style={{ width: BUTTON, height: BUTTON, ...style }}
      {...rest}
    >
      <span
        aria-hidden
        className="absolute inset-[5px] -z-10 rounded-full border bg-[var(--raised)] shadow-[var(--raised-shadow)] transition-colors duration-150 group-hover:border-foreground/30 motion-reduce:transition-none"
      />
      {children}
    </button>
  );
});

/** The small round "..." beside a corner button. */
export const MoreButton = forwardRef<HTMLButtonElement, Omit<Props, "children">>(function MoreButton({ label, on, className, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      aria-haspopup="menu"
      aria-expanded={on}
      className={cn(
        "pointer-events-auto grid size-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground motion-reduce:transition-none",
        on && "bg-foreground/[0.07] text-foreground",
        RING,
        className,
      )}
      {...rest}
    >
      <Dots />
    </button>
  );
});

/** The row of actions a "..." opens: a small pill beside the button, so it never covers the fan or the list. */
export function ActionPill({ label, align, children, className }: { label: string; align: "left" | "right"; children: ReactNode; className?: string }) {
  return (
    <div
      role="group"
      aria-label={label}
      data-align={align}
      className={cn("pointer-events-auto flex h-7 items-center rounded-full border bg-card px-1 text-xs shadow-[var(--shadow)]", className)}
    >
      {children}
    </div>
  );
}

export function PillAction({ children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn("rounded-full px-2.5 py-1 leading-none whitespace-nowrap hover:bg-accent disabled:opacity-40 disabled:hover:bg-transparent", RING)}
      {...rest}
    >
      {children}
    </button>
  );
}
