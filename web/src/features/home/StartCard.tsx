import { type ComponentType, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useFlag } from "@/flags/useFlag";
import { modules } from "@/routes/modules";

type Guide = ComponentType<{ heading?: "h1" | "h2"; actions?: ReactNode }>;

/**
 * The guide comes from the Start feature module as the build lists it (routes/modules, swapped per share profile),
 * never by a direct import: a public snapshot does not carry that screen at all, so it has no card either.
 * Read at render time because this file is itself imported by a screen module.
 */
const startGuide = (): Guide | undefined =>
  (Object.entries(modules).find(([file]) => file.endsWith("/features/start/index.tsx"))?.[1] as { StartGuide?: Guide } | undefined)?.StartGuide;

/**
 * The "Start here" guide on Home (flag screen.start), only on request: the `?start` link, which `/start` redirects
 * to. Home itself opens on the map, never on a page of instructions (design contract: little text on working
 * screens). Close drops the param through `onDismissed`. A flat section the width of the screen, ended by a line,
 * so the guide's own cards are never cards inside a card.
 */
export function StartCard({ forced = false, onDismissed }: { forced?: boolean; onDismissed?: () => void }) {
  const on = useFlag("screen.start");
  const StartGuide = startGuide();
  if (!on || !StartGuide || !forced) return null;
  return (
    <section className="mb-6 w-full min-w-0 border-b pb-6" data-testid="start-card">
      <StartGuide
        heading="h2"
        actions={
          <Button variant="ghost" size="sm" className="shrink-0" onClick={onDismissed}>
            Close
          </Button>
        }
      />
    </section>
  );
}
