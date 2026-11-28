import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The name of an icon-only control, shown after 0.6 seconds of hover and at once on keyboard focus
 * (design contract N9: icons carry no words, each names itself on a long hover). CSS only: no state, no portal.
 * The control keeps its own accessible name; this text is for the eye, so it stays out of the accessibility tree
 * until it shows.
 */
export function Tip({
  label,
  side = "bottom",
  className,
  children,
}: {
  label: string;
  /** Where the name appears: under the control, or to its right (a vertical rail). */
  side?: "bottom" | "right";
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn("group/tip relative inline-flex", className)}>
      {children}
      {/* design-rule-allow A1: a tooltip naming the control beside it, not an action */}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none invisible absolute z-50 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-xs text-background opacity-0 transition-[opacity,visibility] duration-100",
          "group-hover/tip:visible group-hover/tip:opacity-100 group-hover/tip:delay-[600ms] group-focus-within/tip:visible group-focus-within/tip:opacity-100",
          side === "right" ? "left-full top-1/2 ml-2 -translate-y-1/2" : "left-1/2 top-full mt-1.5 -translate-x-1/2",
        )}
      >
        {label}
      </span>
    </span>
  );
}
