import { SYSTEM_TABS } from "@/routes/search";
import { routeOffered, ROUTE_DEFS } from "@/routes/defs";
import { formatKbs } from "@/lib/kbSelection";
import { flag } from "@/flags";
import { useCorners } from "./corners/cornersStore";
import { useUi } from "@/app/ui-store";
import { useGraphUi } from "../store";
import { useGallery } from "../views/galleryStore";
import { LINE_COPY } from "./copy";
import { makeLayer } from "../layers/model";
import { useLayers } from "../layers/store";
import type { ToolHost } from "../hostContext";
import type { GraphTool } from "../tools";

/** The section a command is listed under. */
export type CommandGroup = "View" | "Panels" | "Knowledge bases" | "Go to";

export const GROUP_ORDER: readonly CommandGroup[] = ["View", "Panels", "Knowledge bases", "Go to"];

/** The name of an icon in the panel's small icon set (SearchPanel maps it to a drawing). */
export type CommandIcon = "fit" | "zoom-in" | "zoom-out" | "reheat" | "refresh" | "labels" | "filters" | "layout" | "help" | "tool" | "kb" | "go" | "think" | "favorite" | "arrange" | "surprise" | "play" | "picture";

export interface Command {
  id: string;
  label: string;
  group: CommandGroup;
  icon: CommandIcon;
  /** A short quiet hint at the right (a shortcut, or what it opens). */
  hint?: string;
  /** A command that only fills the search line with this text (and keeps it open) instead of running at once. */
  fill?: string;
  /** For tools: the registered tool's own icon. */
  toolIcon?: GraphTool["icon"];
  /** Extra words the filter matches. */
  keywords?: string;
  run: () => void;
}

export interface KbChoice {
  id: string;
  name: string;
  active: boolean;
  error?: string | null;
}

/** What the commands act on: the same handlers the toolbar uses, handed in by GraphScreen. */
export interface CommandCtx {
  onFit: () => void;
  onZoom: (factor: number) => void;
  onReheat: () => void;
  onRefresh: () => void;
  tools: readonly GraphTool[];
  host: ToolHost;
  /** Merge params into the URL (the `kbs` param picks the knowledge bases the graph shows). */
  setParams?: (patch: Record<string, string | undefined>) => void;
  /** Knowledge bases to switch between; empty unless flag kb-view is on in a live app. */
  kbs: readonly KbChoice[];
  /** The share build has no chat, no think capture and no system screens. */
  share: boolean;
  /** The switcher's views (the same cards as the pinned panel), each a `/view` command. */
  views?: readonly { id: string; name: string; run: () => void }[];
  /** The arrangements on offer (the Arrange menu's list), each an `/arrange` command with its number key. */
  arranges?: readonly { id: string; name: string; key: string; run: () => void }[];
  /** What else the graph does as it stands (the Arrange menu's actions: a surprise, the replay, a picture). */
  extras?: readonly { id: string; label: string; icon: CommandIcon; keywords?: string; run: () => void }[];
}

const openPanel = (id: string) => useGraphUi.setState({ railOpen: false, flyout: id });

/** The "Go to" part of the list (screens, quick thought, system tabs), shared by the graph's line and the overlay on other screens. */
export function goCommands(host: ToolHost, share: boolean): Command[] {
  const out: Command[] = [];
  // the palette's "Go to" list, minus the screen we are on and the ones folded into a System tab
  for (const r of ROUTE_DEFS) {
    if (r.id === "graph" || r.movedTo || !routeOffered(r)) continue;
    out.push({ id: `go:${r.id}`, label: r.label, group: "Go to", icon: "go", hint: r.blurb, run: () => host.go(r.path) });
  }
  if (!share) {
    if (flag("screen.think")) {
      out.push({ id: "think-capture", label: "Quick thought", group: "Go to", icon: "think", hint: "to the think inbox", run: () => useUi.getState().setCaptureOpen(true) });
    }
    for (const t of SYSTEM_TABS) {
      const name = t === "kbs" ? "Knowledge bases" : t[0]!.toUpperCase() + t.slice(1);
      out.push({
        id: `system:${t}`,
        label: `System: ${name}`,
        group: "Go to",
        icon: "go",
        run: () => host.go("/system", t === "overview" ? undefined : { tab: t }),
      });
    }
  }
  return out;
}

/** Everything the toolbar and the command palette offer for the graph, as one flat list (order = display order). */
/** Open the pinned corner with its name field, so the view on screen can be pinned under a name. */
function pinThisView(): void {
  const corners = useCorners.getState();
  if (!corners.has("pins")) corners.toggle("pins");
  corners.startEdit({ kind: "pin" });
}

export function buildCommands(c: CommandCtx): Command[] {
  const out: Command[] = [
    { id: "fit", label: "Fit to view", group: "View", icon: "fit", hint: "F", keywords: "zoom reset centre", run: c.onFit },
    { id: "zoom-in", label: "Zoom in", group: "View", icon: "zoom-in", hint: "+", keywords: "closer bigger", run: () => c.onZoom(1.25) },
    { id: "zoom-out", label: "Zoom out", group: "View", icon: "zoom-out", hint: "-", keywords: "farther smaller", run: () => c.onZoom(1 / 1.25) },
    { id: "reheat", label: "Reheat layout", group: "View", icon: "reheat", keywords: "settle force simulation spread", run: c.onReheat },
    { id: "refresh", label: "Refresh graph", group: "View", icon: "refresh", keywords: "reload update", run: c.onRefresh },
    ...(c.views ?? []).map<Command>((v) => ({ id: `view:${v.id}`, label: `View: ${v.name}`, group: "View", icon: "labels", keywords: "switch show", run: v.run })),
    ...(c.arranges ?? []).map<Command>((a) => ({ id: `arrange:${a.id}`, label: `Arrange: ${a.name}`, group: "View", icon: "arrange", hint: a.key, keywords: "layout arrangement place dense", run: a.run })),
    ...(c.extras ?? []).map<Command>((x) => ({ id: x.id, label: x.label, group: "View", icon: x.icon, keywords: x.keywords, run: x.run })),
    {
      id: "labels",
      label: "Labels and views",
      group: "Panels",
      icon: "labels",
      keywords: "rail importance stories",
      run: () => useGraphUi.setState((s) => ({ railOpen: !s.railOpen, flyout: null })),
    },
    { id: "views", label: LINE_COPY.views.command.label, group: "View", icon: "labels", hint: LINE_COPY.views.command.hint, keywords: "saved pinned recent ready", fill: "/views ", run: () => {} } satisfies Command,
    // the pinned corner holds only pinned views, so pinning the view on screen is a command
    ...(!c.share
      ? [{ id: "pin-view", label: LINE_COPY.pinCommand.label, group: "View", icon: "labels", hint: LINE_COPY.pinCommand.hint, keywords: "pin save keep remember view", run: pinThisView } satisfies Command]
      : []),
    { id: "gallery", label: LINE_COPY.gallery.command.label, group: "View", icon: "labels", hint: LINE_COPY.gallery.command.hint, keywords: "views ready pinned recent browse", run: () => useGallery.getState().show() } satisfies Command,
    { id: "favorites", label: LINE_COPY.favoritesCommand.label, group: "View", icon: "favorite", hint: LINE_COPY.favoritesCommand.hint, keywords: "starred marked pages", fill: "/favorites ", run: () => {} } satisfies Command,
    {
      id: "favorite-focus",
      label: LINE_COPY.favoriteFocus.label,
      group: "View",
      icon: "favorite",
      hint: LINE_COPY.favoriteFocus.hint,
      keywords: "starred marked connect join path tree steiner between",
      run: () => void useLayers.getState().apply("replace", [makeLayer("show", "nodes", { nodes: [{ t: "favoriteFocus" }] })]),
    } satisfies Command,
    { id: "filters", label: "Filters", group: "Panels", icon: "filters", keywords: "types depth rules", run: () => openPanel("filter") },
    { id: "layout", label: "Layout and sync", group: "Panels", icon: "layout", keywords: "force live sync", run: () => openPanel("layout") },
    ...c.tools.map<Command>((t) => ({
      id: `tool:${t.id}`,
      label: t.label,
      group: "Panels",
      icon: "tool",
      toolIcon: t.icon,
      hint: t.shortcut ? t.shortcut.toUpperCase() : undefined,
      run: () => openPanel(t.id),
    })),
    { id: "help", label: "Shortcuts", group: "Panels", icon: "help", keywords: "help keys keyboard", run: () => openPanel("help") },
  ];
  for (const k of c.kbs) {
    if (k.error) continue;
    out.push({
      id: `kb:${k.id}`,
      label: `Show ${k.name || k.id} only`,
      group: "Knowledge bases",
      icon: "kb",
      hint: k.active ? "this app" : "view only",
      keywords: "switch knowledge base",
      run: () => c.setParams?.({ kbs: formatKbs([k.id], c.kbs.find((x) => x.active)?.id ?? null) }),
    });
  }
  out.push(...goCommands(c.host, c.share));
  return out;
}

/** The commands matching the text after the slash: every word must appear in the label, group or keywords. */
export function filterCommands(all: readonly Command[], text: string): Command[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...all];
  return all.filter((c) => {
    const hay = `${c.label} ${c.group} ${c.keywords ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Edit distance between two short strings. */
function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] ?? 0;
}

function sharedPrefix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/** Whether a typed word fits a word of a command's name: the same word, its start, or one letter off. */
function wordFits(w: string, lw: string): boolean {
  if (w === lw) return true;
  if (w.length >= 3 && lw.startsWith(w)) return true;
  return w.length >= 3 && Math.abs(w.length - lw.length) <= 1 && levenshtein(w, lw) <= 1;
}

/**
 * How well a line fits a command's name, 0..1: the words that fit a word of the label, over the larger of the two word
 * counts. "zoom out" fits Zoom out at 1; a long sentence that shares a word or two with a name scores near 0.
 */
export function commandScore(c: Pick<Command, "label">, text: string): number {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const labelWords = c.label.toLowerCase().split(/[\s:]+/).filter(Boolean);
  if (!words.length || !labelWords.length) return 0;
  const fit = words.filter((w) => labelWords.some((lw) => wordFits(w, lw))).length;
  return fit / Math.max(words.length, labelWords.length);
}

/** Closest options below this score are not offered (flag line-routing): a sentence is not a typo of a command. */
export const MIN_CLOSEST = 0.34;

/** Up to `limit` commands nearest to the text: most shared word prefixes first, then the smallest edit distance on the label. */
export function closestCommands(all: readonly Command[], text: string, limit = 3, minScore = 0): Command[] {
  if (minScore > 0) all = all.filter((c) => commandScore(c, text) >= minScore);
  const t = text.trim().toLowerCase();
  const words = t.split(/\s+/).filter(Boolean);
  const scored = all.map((c) => {
    const label = c.label.toLowerCase();
    const labelWords = label.split(/\s+/);
    const prefixes = words.reduce((n, w) => n + Math.max(0, ...labelWords.map((lw) => (sharedPrefix(w, lw) >= Math.min(2, w.length) ? sharedPrefix(w, lw) : 0))), 0);
    return { c, prefixes, dist: levenshtein(t, label) };
  });
  scored.sort((x, y) => y.prefixes - x.prefixes || x.dist - y.dist);
  return scored.slice(0, limit).map((s) => s.c);
}
