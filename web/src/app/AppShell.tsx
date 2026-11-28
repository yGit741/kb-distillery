import { lazy, Suspense, type CSSProperties } from "react";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { Activity, Circle, House, Inbox, Moon, Share2, Sun, Waypoints, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { routeOffered } from "@/routes/defs";
import { ROUTES } from "@/routes/registry";
import { ShareFooter } from "@/share/ShareFooter";
import { useTheme } from "@/theme/theme";
import { CommandPalette } from "./CommandPalette";
import { SearchOverlay } from "@/features/graph/shell/SearchOverlay";
import { ShareChip } from "./ShareChip";
import { ToursMenu } from "./ToursMenu";
import { KbBadge } from "./KbBadge";
import { inKnowledge, KNOWLEDGE_TABS, SPLIT_TOP, useDataSystemSplit } from "./knowledgeNav";
import { ReadOnlyBanner } from "./ReadOnlyBanner";
import { useEmbed } from "./embed";
import { useHeaderFolded } from "./headerFold";
import { HEADER_SLOT_ID } from "./headerSlot";
import { useDataSource } from "@/api";
import { flag } from "@/flags";
import { useFlag } from "@/flags/useFlag";
import { IS_SHARE } from "@/share/env";

// Quick capture ships with the think feature; the lazy import keeps it out of builds where the flag is off.
const QuickCapture = lazy(() => import("@/features/think/QuickCapture"));
// The Cmd-J quick ask (flag `agent-mode`) is lazy for the same reason.
const QuickAsk = lazy(() => import("@/features/chat/QuickAsk"));

const NAV_LINK = "shrink-0 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground [&.active]:bg-accent-soft [&.active]:text-primary";

const RAIL_LINK = "grid size-9 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground [&.active]:bg-accent-soft [&.active]:text-primary [&_svg]:size-[18px]";
/** One line icon per place. A place with no icon of its own gets a plain ring, never a word. */
const RAIL_ICON: Record<string, LucideIcon> = { home: House, ingest: Inbox, system: Activity, share: Share2 };

/**
 * Flag ui.data-system-split: the places (Home, Knowledge, Ingest, System) as a narrow icon rail on the left
 * (design contract N1). The parts of a place are the tab row on top of its screens (N2): Knowledge is active on
 * Graph, Pages and Think, which get KnowledgeTabs; Ingest and System have theirs. Icons carry no words: each
 * names itself after 0.6 seconds of hover (N9), and keeps its name for a screen reader.
 * On the graph the rail folds away with the bar (flag header-fold), so the graph keeps the whole screen.
 */
function Rail({ pathname, folded }: { pathname: string; folded: boolean }) {
  const knowledge = inKnowledge(pathname);
  const top = (id: string) => ROUTES.find((r) => r.id === id && routeOffered(r));
  const item = (id: string) => {
    const r = top(id);
    if (!r) return null;
    const Icon = RAIL_ICON[r.id] ?? Circle;
    return (
      <Tip key={r.id} label={r.label} side="right">
        <Link to={r.path} activeOptions={{ exact: r.path === "/", includeSearch: false }} className={RAIL_LINK}>
          <Icon aria-hidden strokeWidth={1.5} />
          <span className="sr-only">{r.label}</span>
        </Link>
      </Tip>
    );
  };
  return (
    <aside
      aria-hidden={folded || undefined}
      inert={folded}
      data-folded={folded || undefined}
      // the rail and the bar are one frame: the same surface, and the rail's top cell carries the bar's bottom line on
      className={cn("fixed inset-y-0 left-0 z-40 flex w-12 flex-col items-center border-r bg-card transition-transform duration-200 motion-reduce:transition-none", folded && "-translate-x-full")}
    >
      <nav aria-label="Main" className="flex w-full flex-col items-center gap-1">
        <div className="grid h-12 w-full shrink-0 place-items-center border-b">{item("home")}</div>
        <div className="h-1" aria-hidden />
        <Tip label="Knowledge" side="right">
          <Link to={"/graph" as "/"} data-status={knowledge ? "active" : undefined} className={cn(RAIL_LINK, knowledge && "active")} activeOptions={{ includeSearch: false }}>
            <Waypoints aria-hidden strokeWidth={1.5} />
            <span className="sr-only">Knowledge</span>
          </Link>
        </Tip>
        {SPLIT_TOP.filter((id) => id !== "home").map(item)}
      </nav>
    </aside>
  );
}

/** Knowledge's tab row (flag ui.data-system-split), under the bar on Graph, Pages and Think, as Ingest and System have theirs. */
function KnowledgeTabs() {
  const offered = (id: string) => ROUTES.some((r) => r.id === id && routeOffered(r));
  return (
    <div className="mb-4 flex gap-1 border-b" role="tablist" aria-label="Knowledge sections">
      {KNOWLEDGE_TABS.filter((t) => offered(t.id)).map((t) => (
        <Link
          key={t.id}
          to={t.path as "/"}
          role="tab"
          activeOptions={{ includeSearch: false }}
          className="-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground [&.active]:border-primary [&.active]:text-foreground"
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}

/** One top nav, ONE theme toggle, ONE command palette, one share chip. Screens render in <Outlet/>. */
export function AppShell() {
  const { theme, toggle, elsewhere } = useTheme();
  const embed = useEmbed();
  const agentMode = useFlag("agent-mode");
  useFlag("ui.ingest"); // re-render the nav when a runtime flag that adds a tab arrives
  // flag views-panel: on the graph the dark mode switch lives in the pinned panel (Settings); other screens keep it here
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const onGraph = pathname === "/graph";
  // flag ui.data-system-split: the bar is Home, Knowledge (Graph, Pages, Think), Ingest, System
  const split = useDataSystemSplit();
  // the panel only renders its switch with a server behind it (as Corners does): share and static builds keep the header one
  const panelHasSwitch = useDataSource().kind === "http" && !IS_SHARE;
  // flag graph-corners: on the graph the switch is the bottom-right corner disc instead, still one switch on screen
  // every hook runs on every render (flags can arrive later from the server), then the switch's place is worked out
  const viewsPanelOn = useFlag("views-panel");
  const shellOn = useFlag("graph-shell");
  // flag graph-corners: the bar drops the share chip (deploy status stays on the System screen)
  const cornersOn = useFlag("graph-corners");
  // flag graph-corners: the bar keeps its own switch, right of Tours (the graph has no theme corner)
  const themeInPanel = !cornersOn && ((viewsPanelOn && shellOn && onGraph && panelHasSwitch) || (elsewhere && onGraph));
  // flag header-fold: on the graph the bar folds away above the screen (the graph's chevron brings it back)
  const folded = useHeaderFolded();
  // design contract N1: with the split on, the places are a rail on the left and the bar keeps no nav of its own
  const rail = split && !embed;
  const railShown = rail && !folded;
  return (
    <div
      className={cn("flex min-h-screen flex-col transition-[padding] duration-200 motion-reduce:transition-none", railShown && "pl-12")}
      // the graph is fixed to the viewport: it reads this to leave the rail its strip
      style={{ "--rail": railShown ? "3rem" : "0px" } as CSSProperties}
    >
      {rail && <Rail pathname={pathname} folded={folded} />}
      {!embed && (
      <header
        aria-hidden={folded || undefined}
        inert={folded}
        data-folded={folded || undefined}
        className={cn("sticky top-0 z-40 flex h-12 items-center gap-2 border-b bg-card px-4 transition-transform duration-200 motion-reduce:transition-none", folded && "-translate-y-full")}
      >
        <KbBadge />
        {!split && (
        <nav aria-label="Main" className="flex min-w-0 shrink items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {ROUTES.filter((r) => r.nav && routeOffered(r)).map((r) => (
            <Link
              key={r.id}
              to={r.path}
              activeOptions={{ exact: r.path === "/", includeSearch: false }}
              className={NAV_LINK}
            >
              {r.label}
            </Link>
          ))}
        </nav>
        )}
        <div id={HEADER_SLOT_ID} className="min-w-0 flex-1 px-2" />
        {!cornersOn && <ShareChip />}
        <ToursMenu />
        {!themeInPanel && (
          <Button
            variant="ghost"
            size="icon"
            onClick={toggle}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          >
            {theme === "dark" ? <Sun aria-hidden /> : <Moon aria-hidden />}
          </Button>
        )}
      </header>
      )}
      {!embed && <ReadOnlyBanner />}
      {/* design contract S8: content uses the width, never a centred narrow column */}
      <main className={embed ? "min-w-0 flex-1" : "w-full min-w-0 flex-1 px-4 py-4"}>
        {split && !embed && inKnowledge(pathname) && <KnowledgeTabs />}
        <Outlet />
      </main>
      <ShareFooter />
      <CommandPalette />
      <SearchOverlay />
      {agentMode && (
        <Suspense fallback={null}>
          <QuickAsk />
        </Suspense>
      )}
      {flag("screen.think") && (
        <Suspense fallback={null}>
          <QuickCapture />
        </Suspense>
      )}
    </div>
  );
}
