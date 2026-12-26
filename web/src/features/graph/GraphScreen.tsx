import { keepPreviousData, useQueryClient } from "@tanstack/react-query";
import { EmbeddingLayer } from "./embedding/EmbeddingLayer";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDataSource } from "@/api";
import { useHeaderFolded } from "@/app/headerFold";
import { Empty, ErrorState, Loading } from "@/components/states";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EditPreviewHost } from "@/features/edit-preview/Host";
import { useCapabilities } from "./shell/capabilities";
import { useKb } from "@/lib/store";
import { useApiQuery } from "@/lib/useApiQuery";
import type { GraphSearch } from "@/routes/search";
import { swatchColor } from "./nodeColor";
import { FINDER_ID } from "./Finder";
import { HostContext, type ToolHost } from "./hostContext";
import { useLayer } from "./layerStore";
import { neighboursOf } from "./selection";
import { ArrangeControl } from "./arrange/ArrangeControl";
import { chooseArrange } from "./arrange/choose";
import { useGrow } from "./arrange/grow";
import { GrowBar } from "./arrange/GrowBar";
import { ARRANGE_DATED, ARRANGE_OPTIONS, arrangeKey, arrangeOfKey } from "./arrange/layouts";
import { pictureName, savePicture } from "./arrange/picture";
import { surprisePick } from "./arrange/surprise";
import { shortTitle } from "./encoding/label";
import { BUTTON, EDGE } from "./shell/corners/geometry";
import { applyLook, currentLook, lookText, parseLook } from "./arrange/look";
import { libraryHasDates } from "./arrange/when";
import { useShellStore } from "./shell/shellStore";
import "./tools/register";
import { askAbout, useChatDock } from "./tools/chatDockStore";
import "./directions/register";
import { extendView, makeView, parsePages, scopeIds, type GraphView } from "./pageSearch";
import { buildNeighborMap } from "./graphData";
import { liveEdgeStory, withStoryEdges } from "./storyEdges";
import { GraphCanvas, type CanvasHandle } from "./GraphCanvas";
import { Inspector } from "./Inspector";
import { computeImportance } from "./lab/importance";
import { HoverCard } from "./lab/HoverCard";
import { LabRail } from "./lab/LabRail";
import { DIVE_PARAMS, initialView } from "./defaultView";
import { leaveEmbed, useEmbedView } from "./embedding/store";
import { CALM_STORY, DEFAULT_STORY, storyById, storyKnown, storyOffered, storyTypes } from "./lab/views";
import { viewCards, type ViewCard } from "./shell/corners/panelModel";
import { applySpecV1 } from "./shell/corners/viewSpec";
import { predicateFn } from "./publicPredicate";
import { NodeMenu } from "./NodeMenu";
import { OutsideGroup } from "./OutsideGroup";
import { RimList } from "./RimList";
import { applyQuick } from "./quickFilters";
import { computeVisible } from "./rules";
import { assignAreaColors, assignSupport, colorKey, effectiveColorBy, useAreaPalette } from "./style";
import { registerTypeMarks } from "./encoding/spec";
import { defaultTypes, parseSchema, withDataTypes } from "./schema";
import { applySubject, settledColour, sourceCounts, subjectOf } from "./subject";
import { HealthLayer } from "./health/HealthLayer";
import { SideReader, type ReaderStep } from "./SideReader";
import { useGraphUi } from "./store";
import { Panels } from "./Panels";
import { Corners } from "./shell/corners/Corners";
import { parseKbs } from "@/lib/kbSelection";
import { useFlag } from "@/flags/useFlag";
import { FirstRunCard } from "@/features/first-run/FirstRunCard";
import { relationIndex } from "./relationGroups";
import { TOOLS, toolOn, useVisibleTools, type GraphToolContext } from "./tools";
import { useExperiments } from "./tools/experiments";
import { toModel, type GNode } from "./types";
import { LAYER_TYPES, PAGE_LAYERS, type Layer } from "@/api/model";
import "./tours";
import { GraphShell } from "./shell/GraphShell";
import { HeaderFold } from "./shell/HeaderFold";
import { ChatExplorer } from "./shell/ChatExplorer";
import { DragEdge } from "./shell/DragEdge";
import { ChatRail } from "./shell/ChatRail";
import { BUSY_NOTICE, useChatFull } from "./shell/chatFullStore";
import { defaultFetch } from "./shell/corners/api";
import { loadSession, newChat } from "./shell/corners/sessions";
import { readJson } from "@/features/chat/storage";
import { chatPanelWidth, paneWidth, useShellTop } from "./shell/layout";
import { useFullChat } from "./shell/useFullChat";
import { chatInPanel, useSparkPanel } from "./shell/sparkPanelStore";
import { SparkPanelHost, useSparkOpen } from "./shell/SparkPanelHost";
import { stackCurrent, useLayers } from "./layers/store";
import { marker } from "./shell/shape";
import { useEdgeSelect } from "./edgeSelect";
import { registerArtifactMarks } from "./encoding/spec";
import { EVIDENCE, citedByPage, drillable, evidenceScene, indexArtifacts, permalink, viewScene, type ArtifactIndex, type ArtifactScene } from "./artifacts/model";
import { artifactInfo, enterArtifacts, inArtifacts, leaveArtifacts, useArtifactLayer } from "./artifacts/store";
import { ArtifactBar } from "./artifacts/ArtifactBar";
import { ArtifactCard } from "./artifacts/ArtifactCard";

/** The right pane keeps at least 320px, and the chat (with its list) at least 480px. */
const clampPane = (w: number, total: number) => Math.round(Math.max(320, Math.min(total - 480, w)));

/** How the screen reaches the rest of the app (the router lives in index.tsx; tests pass plain functions). */
export interface GraphHost extends ToolHost {
  pageHref: (slug: string, kb?: string) => string;
  /** Drop URL params once the view they describe is cleared. */
  clearParams: (keys: string[]) => void;
  /** Merge params into the URL (undefined or "" removes one); a view pill writes `view` so the link carries it. */
  setParams: (patch: Record<string, string | undefined>) => void;
}

const LIVE_MS = 10_000;
/** The data layer carries the whole corpus: poll it slowly. */
const LIVE_RAW_MS = 30_000;

export function GraphScreen({ search, host }: { search: GraphSearch; host: GraphHost }) {
  const ds = useDataSource();
  const qc = useQueryClient();
  const live = useGraphUi((s) => s.liveSync);
  const kbViewOn = useFlag("kb-view") && ds.kind !== "embedded";
  // which knowledge bases (the header menu writes `?kbs=`): [] = the server's own; `none` = nothing picked
  const picked = kbViewOn ? parseKbs(search.kbs) : null;
  const noneShown = picked !== null && !picked.length;
  const kbs = useMemo(() => picked ?? [], [picked?.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  // `?chat=` (flag chat-full): /chat and /chat/<id> land here; the full chat opens on that chat, then the param goes
  const chatFull = useFlag("chat-full");
  const firstRun = useFlag("screen.first-run");
  const sparkChat = useFlag("spark-chat");
  const chatFlag = chatFull && sparkChat;
  const chatParam = search.chat;
  const askParam = search.ask;
  useEffect(() => {
    if (!chatParam || !chatFlag || !chatInPanel()) return;
    let live = true;
    void (async () => {
      // an open panel is never remounted for nothing: a remount aborts a streaming answer and drops the draft
      const panel = useSparkPanel.getState();
      const store = useChatFull.getState();
      const plain = (id: string) => id.replace(/^kb-chat:/, "");
      const here = readJson<{ id?: string } | null>("session", "kbchat.chat", null)?.id;
      const stay = (note: string) => store.setNotice(note);
      let remount = !panel.open;
      if (chatParam === "new") {
        if (panel.open && store.busy) stay(BUSY_NOTICE);
        else {
          newChat();
          remount = false;
        }
      } else if (chatParam !== "open" && !(panel.open && here && plain(here) === plain(chatParam))) {
        if (panel.open && store.busy) stay(BUSY_NOTICE);
        else {
          try {
            await loadSession(defaultFetch, chatParam);
            remount = true;
          } catch {
            // an id the server does not know must not show whatever chat the browser held last
            newChat();
            remount = false;
            store.setNotice("That chat was not found, so this is a new one.");
          }
        }
      }
      if (!live) return;
      store.setFull(true);
      if (askParam) {
        if (panel.open) store.insertText(askParam);
        else useChatDock.getState().ask(askParam);
      } else if (remount) panel.show();
      host.clearParams(["chat", "ask"]);
    })();
    return () => {
      live = false;
    };
  }, [chatParam, askParam, chatFlag]); // eslint-disable-line react-hooks/exhaustive-deps
  // the data layer is the server's own knowledge base's: it is off while other knowledge bases are shown
  const rawOn = useLayer((s) => s.rawOn) && ds.kind !== "embedded" && !kbs.length;
  const q = useApiQuery(["graph", rawOn, kbs.join(",")], (d) => d.getGraph({ ...(rawOn ? { raw: true } : {}), ...(kbs.length ? { kbs } : {}) }), {
    enabled: !noneShown,
    refetchInterval: live ? (rawOn ? LIVE_RAW_MS : LIVE_MS) : false,
    // switching the data layer on or off keeps the canvas (and its positions) until the new snapshot lands
    placeholderData: keepPreviousData,
  });
  const snap = q.data;

  // The model is rebuilt only when the wiki changed (etag), not on every poll.
  const etag = snap?.etag;
  const model = useMemo(() => (snap ? toModel(snap) : null), [etag, snap?.layer]); // eslint-disable-line react-hooks/exhaustive-deps
  // a view that draws a relation (Citations: `cites`) swaps the links for it; every other view draws the model as is
  const edgeStory = useGraphUi((s) => liveEdgeStory(s.edgeStory, s.shownTypes, storyById));
  const drawn = useMemo(() => (model ? withStoryEdges(model, storyById(edgeStory)) : null), [model, edgeStory]);
  // the kit's types, plus any type the pages carry that the kit does not define (an imported OKF bundle's), so the
  // Map, the legend and the marks treat them as real types
  const schema = useMemo(() => {
    const inData = (snap?.nodes ?? []).map((n) => n.type);
    const s = withDataTypes(parseSchema(snap?.schema), inData);
    // marks go to the types this kb has, so its first own concept type takes the first free symbol
    const present = new Set(inData);
    registerTypeMarks(s.types.filter((t) => present.has(t.id)));
    return s;
  }, [etag]); // eslint-disable-line react-hooks/exhaustive-deps
  // a node of another knowledge base opens its page read-only (`?kb=`); ids may be `<kb>:<slug>`
  const kbHost = useMemo<GraphHost>(() => {
    if (!model) return host;
    const own = new Set((snap?.kbs ?? []).filter((k) => k.active).map((k) => k.id));
    const nodes = new Map(model.nodes.map((n) => [n.id, n]));
    const ref = (id: string): [string, string | undefined] => {
      const n = nodes.get(id);
      return n ? [n.slug ?? n.id, n.kb && !own.has(n.kb) ? n.kb : undefined] : [id, undefined];
    };
    return {
      ...host,
      openPage: (id) => {
        const [slug, kb] = ref(id);
        if (kb) host.openPage(slug, kb);
        else host.openPage(slug);
      },
      pageHref: (id) => {
        const [slug, kb] = ref(id);
        return kb ? host.pageHref(slug, kb) : host.pageHref(slug);
      },
      foreignKb: (id) => ref(id)[1],
    };
  }, [host, model, snap?.kbs]);
  // picking knowledge bases shows each one's default types, even over a type filter saved for the server's own
  const kbsKey = kbs.join(",");
  useEffect(() => {
    if (!kbsKey || !etag) return;
    const shown = useGraphUi.getState().shownTypes;
    const defaults = [...defaultTypes(schema, model?.nodes ?? [])];
    if (shown && defaults.some((t) => !shown.has(t))) useGraphUi.setState({ shownTypes: new Set([...shown, ...defaults]) });
  }, [kbsKey, etag]); // eslint-disable-line react-hooks/exhaustive-deps

  // the intermediate layer (a template's artifacts/graph.json) of the one knowledge base on the graph, the server's own
  // or a picked one (several on one canvas have none): `?code=` draws a template view of it (or the Evidence view) in
  // place of the pages, `?in=` the artifact drilled into. Flag graph.artifacts: off, nothing is asked and nothing changes
  const artFlag = useFlag("graph.artifacts");
  const artKb = kbs.length === 1 ? kbs[0] : "";
  const artQ = useApiQuery(["artifacts", artKb], (d) => d.getArtifacts(artKb ? { kb: artKb } : undefined), { enabled: artFlag && kbs.length <= 1, staleTime: 60_000, retry: false });
  const ix = useMemo(() => {
    const none = !artFlag || kbs.length > 1 || !artQ.data?.nodes?.length;
    // like registerTypeMarks above: the marks follow the layer on the graph, and go when it does
    registerArtifactMarks(none ? {} : (artQ.data!.types ?? {}));
    if (none) return null;
    return indexArtifacts(artQ.data!);
  }, [artQ.data, kbs.length, artFlag]);
  const code = ix && search.code ? search.code : null;
  const scene = useMemo((): ArtifactScene | null => {
    if (!ix || !code || !model) return null;
    if (code === EVIDENCE) return evidenceScene(ix, model, schema);
    const view = ix.views.find((v) => v.id === code);
    return view ? viewScene(ix, view, search.in ?? null) : null;
  }, [ix, code, search.in, model, schema]);
  const goArtifacts = useCallback((to: string | null, at?: string | null) => host.setParams({ code: to ?? undefined, in: at ?? undefined, select: undefined, focus: undefined }), [host]);
  const lastScene = useRef<ArtifactScene | null>(null);
  useLayoutEffect(() => {
    const was = lastScene.current;
    lastScene.current = scene;
    if (!scene && !was) return;
    useKb.getState().clearSelection();
    if (scene) enterArtifacts(scene.types, scene.colorBy);
    else leaveArtifacts();
    useGraphUi.getState().fit();
  }, [scene]);
  const artInfo = useMemo(() => (ix ? artifactInfo(ix.graph, ix.pageNodes.size) : null), [ix]);
  useEffect(() => useArtifactLayer.getState().register(ix?.views ?? [], !!ix?.pageNodes.size, scene ? code : null, goArtifacts, artInfo), [ix, scene, code, goArtifacts, artInfo]);
  useEffect(() => () => leaveArtifacts(), []);

  if (noneShown)
    return (
      <FullBleed>
        <div className="p-4">
          <Empty>No knowledge base is shown. Pick one from the menu on the knowledge base name, top left.</Empty>
        </div>
      </FullBleed>
    );
  if (q.isLoading) return <FullBleed><div className="p-4"><Loading label="Loading graph" rows={4} /></div></FullBleed>;
  if (q.isError || !snap || !model)
    return (
      <FullBleed>
        <div className="p-4">
          <ErrorState title="Could not load the graph." error={q.error} onRetry={() => void q.refetch()} />
        </div>
      </FullBleed>
    );
  if (!model.nodes.length)
    return (
      <FullBleed>
        {firstRun ? <FirstRunCard host={host} /> : <div className="p-4"><Empty>The vault has no pages yet.</Empty></div>}
      </FullBleed>
    );
  return (
    <FullBleed>
      <Loaded
        model={scene?.model ?? drawn ?? model}
        schema={scene?.schema ?? schema}
        art={ix ? { ix, scene, code, go: goArtifacts, pages: model } : undefined}
        host={kbHost}
        search={search}
        generatedAt={snap.generated_at}
        refreshing={q.isFetching}
        onRefresh={() => void qc.invalidateQueries({ queryKey: ["graph"] })}
        dsKind={ds.kind}
      />
      {ds.kind !== "embedded" && <EditPreviewHost preview={search.preview} />}
    </FullBleed>
  );
}

/** Concepts by theme was applied in this page load (module state: a reload starts over) */
let openedOnConcepts = false;
/** for tests: start over as on a reload */
export const resetOpenedOnConcepts = (): void => {
  openedOnConcepts = false;
};

/** The screen sits under the 48px header and fills the rest of the viewport (the graph needs the room); while the bar is folded away it takes the whole viewport. */
function FullBleed({ children }: { children: React.ReactNode }) {
  const folded = useHeaderFolded();
  return (
    <div
      className={cn("fixed bottom-0 left-[var(--rail,0px)] right-0 z-30 overflow-hidden bg-background transition-[top,left] duration-200 motion-reduce:transition-none", folded ? "top-0" : "top-12")}
      data-testid="graph-screen"
      data-header-folded={folded || undefined}
    >
      {children}
    </div>
  );
}

/** The rail sits beside the graph on a desktop and over it on a phone. */
function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.innerWidth >= 640);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= 640);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return wide;
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && t.matches("input, textarea, select, [contenteditable=true]");

/** px right of the docked Details card that a selected page needs, so the name centred on its dot stays readable */
const DETAILS_NAME_AIR = 130;

function Loaded({
  model,
  schema,
  host: pageHost,
  search,
  generatedAt,
  refreshing,
  onRefresh,
  dsKind,
  art,
}: {
  model: ReturnType<typeof toModel>;
  /** the artifact layer, when the knowledge base has one; `scene` is set while a view of it is drawn */
  art?: { ix: ArtifactIndex; scene: ArtifactScene | null; code: string | null; go: (code: string | null, at?: string | null) => void; pages: ReturnType<typeof toModel> };
  schema: ReturnType<typeof parseSchema>;
  host: GraphHost;
  search: GraphSearch;
  generatedAt: string;
  refreshing: boolean;
  onRefresh: () => void;
  dsKind: string;
}) {
  const scene = art?.scene ?? null;
  // while artifacts are drawn, opening one goes to its code at its source host; a page (the Evidence view) opens as ever
  const host = useMemo<GraphHost>(() => {
    if (!art?.scene) return pageHost;
    const ix = art.ix;
    const arts = new Set(art.scene.model.nodes.filter((n) => n.layer === "artifact").map((n) => n.id));
    const isArt = (id: string) => arts.has(id);
    return {
      ...pageHost,
      openPage: (id, kb) => {
        if (!isArt(id)) return pageHost.openPage(id, kb);
        const href = permalink(ix.graph, ix.byId.get(id));
        if (href) window.open(href, "_blank", "noreferrer");
      },
      pageHref: (id, kb) => (isArt(id) ? (permalink(ix.graph, ix.byId.get(id)) ?? "#") : pageHost.pageHref(id, kb)),
    };
  }, [pageHost, art]);
  const caps = useCapabilities();
  const visibleTools = useVisibleTools();
  // first visit: the calm default (concepts only, sources hidden until the Sources view) is set before the first
  // render builds the canvas, so nothing moves after the first frame (an effect would apply it a frame late and relayout)
  const firstBare = useRef(!search.view && !search.layer && !DIVE_PARAMS.some((k) => search[k] !== undefined && search[k] !== "") && initialView(search) === undefined);
  const calmDone = useRef(false);
  if (!calmDone.current) {
    calmDone.current = true;
    if (firstBare.current && useGraphUi.getState().story === DEFAULT_STORY) useGraphUi.getState().applyStory(CALM_STORY);
  }
  const shellTop = useShellTop();
  const sparkOpen = useSparkOpen();
  const { full: fullChat, folded: foldedChat } = useFullChat();
  // every page load opens on Concepts coloured by theme, whatever view an earlier visit left (a link that names a view
  // still wins). Set before the first render builds the canvas, like the calm default. A load that opens on a named
  // view uses up the chance too, so coming back to a bare graph later in the same page load keeps whatever was picked meanwhile.
  if (!openedOnConcepts) {
    openedOnConcepts = true;
    if (firstBare.current) {
      if (useEmbedView.getState().view) leaveEmbed(false);
      useGraphUi.getState().applyStory(CALM_STORY);
    }
  }
  const sparkPanelW = useChatFull((s) => s.panelW);
  const explorerOpen = useChatFull((s) => s.explorerOpen);
  const paneW = useChatFull((s) => s.paneW);
  const viewerH = useChatFull((s) => s.viewerH);
  const ds = useDataSource();
  const ui = useGraphUi();
  // the page viewer under the graph in the full chat: shown only while a page is open in it
  const viewerShown = explorerOpen && !!ui.readerSlug;
  // the page viewer under the graph in the full chat shows only once a page is opened (a click on a node, a cited
  // page): growing to full with a page left open from before keeps it shut
  const seenReader = useRef(ui.readerSlug);
  useEffect(() => {
    const changed = ui.readerSlug !== seenReader.current;
    seenReader.current = ui.readerSlug;
    if (fullChat && ui.readerSlug && changed) useChatFull.getState().setExplorerOpen(true);
  }, [fullChat, ui.readerSlug]);
  const selection = useKb((s) => s.selection);
  const canvas = useRef<CanvasHandle>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  /** the right-click menu on empty space: spread the nodes around the point, or fit the view */
  const [bgMenu, setBgMenu] = useState<{ x: number; y: number } | null>(null);
  const [note, setNote] = useState("");

  // area colours by size, before anything below colours a node, a hull or a key row
  // variant area-colours: Current, Field or Clear, with the light or dark set to match the theme on screen
  const areaHues = useAreaPalette();
  useMemo(() => assignAreaColors(model.nodes, areaHues), [model, areaHues]);
  const byId = useMemo(() => new Map(model.nodes.map((n) => [n.id, n] as const)), [model]);
  const neighbors = useMemo(() => buildNeighborMap(model.links), [model]);
  // the source count behind each concept, kept in ./style for the "support" colouring; set while rendering (not in
  // an effect) so the colour memos below already read it
  useMemo(() => assignSupport(sourceCounts(model.nodes, neighbors)), [model, neighbors]);
  const relations = useMemo(() => (model.relations ? relationIndex(model.relations) : undefined), [model]);
  const relationCounts = useMemo(() => (model.relations ?? []).reduce((m, r) => m.set(r.kind, (m.get(r.kind) ?? 0) + 1), new Map<string, number>()), [model]);
  const relationKinds = useMemo(() => new Set(relationCounts.keys()), [relationCounts]);
  const shownTypes = useMemo(() => {
    if (scene) return scene.types;
    if (ui.shownTypes !== undefined) return ui.shownTypes;
    // a view that names layers (Map) draws those layers of this kb's own schema, whatever its kit
    const fromStory = storyTypes(storyById(ui.story), schema);
    if (fromStory) return fromStory;
    return defaultTypes(schema, model.nodes);
  }, [ui.shownTypes, ui.story, schema, model, scene]);
  // a `>` view that restricts the pages owns the screen: its chips under the line say what is drawn, so the view
  // pill does not float over the graph as well
  const stackLayers = useLayers((s) => s.stack.layers.length);
  const stackApplied = useLayers((s) => s.applied);
  const stackLive = useGraphUi((s) => stackCurrent(stackApplied, marker(s)));
  const layerView = stackLayers > 0 && stackLive;
  // flag knowledge-health: concepts alone, coloured by source support, is the Health view
  const healthOn = useFlag("knowledge-health");
  const healthView = healthOn && subjectOf(schema, shownTypes, effectiveColorBy(ui.colorBy)) === "health";
  // the Health colouring restored outside Health (a saved view, a typed shape, the flag off) falls back to the view's own
  useEffect(() => {
    const settled = settledColour(effectiveColorBy(ui.colorBy), healthOn, schema, shownTypes);
    if (settled) useGraphUi.setState({ colorBy: settled });
  }, [ui.colorBy, healthOn, schema, shownTypes]);
  const filtered = useMemo(
    () =>
      computeVisible(model.nodes, {
        shownTypes,
        shownDepths: ui.shownDepths,
        search: ui.search,
        rules: ui.rules,
        restrict: ui.view?.shown ?? null,
        force: !!ui.view,
        revealed: ui.revealed,
        keep: predicateFn(ui.predicate),
        hiddenKeys: ui.hiddenKeys,
        keyOf: (n) => colorKey(n, effectiveColorBy(ui.colorBy)),
      }),
    [model, shownTypes, ui.shownDepths, ui.search, ui.rules, ui.view, ui.revealed, ui.predicate, ui.hiddenKeys, ui.colorBy],
  );
  // what the screen draws before any view: a `>` hide takes pages out of this, never out of every page
  const baseDrawn = useMemo(
    () =>
      computeVisible(model.nodes, {
        shownTypes,
        shownDepths: ui.shownDepths,
        search: ui.search,
        rules: ui.rules,
        restrict: null,
        force: false,
        revealed: ui.revealed,
        keep: predicateFn(ui.predicate),
        hiddenKeys: ui.hiddenKeys,
        keyOf: (n) => colorKey(n, effectiveColorBy(ui.colorBy)),
      }),
    [model, shownTypes, ui.shownDepths, ui.search, ui.rules, ui.revealed, ui.predicate, ui.hiddenKeys, ui.colorBy],
  );
  // the legend's one-click filters run last, on what the others left (./quickFilters)
  const visible = useMemo(() => applyQuick(filtered, byId, neighbors, selection, ui.quick), [filtered, byId, neighbors, selection, ui.quick]);
  // a view that draws a relation (Citations) shows the pages no such link reaches as one small group at the side
  const drawsEdges = !!liveEdgeStory(ui.edgeStory, ui.shownTypes, storyById);
  const outside = useMemo(
    () => (drawsEdges ? [...filtered].filter((id) => !visible.has(id) && !neighbors.get(id)?.length).map((id) => byId.get(id)!).filter(Boolean) : []),
    [drawsEdges, filtered, visible, neighbors, byId],
  );
  const imp = useMemo(() => computeImportance({ visible, byId, neighbors, cfg: ui.lab }), [visible, byId, neighbors, ui.lab]);
  const wide = useWide();
  const stats = `${visible.size} of ${model.nodes.length} pages · ${model.links.length} links · ${generatedAt.slice(0, 16).replace("T", " ")}${dsKind === "embedded" ? " · snapshot" : ""}`;

  // ---- views (search, picked pages, scope)
  const setView = useCallback(
    (view: GraphView | null, emptyNote = "", select = true) => {
      useGraphUi.setState({ view });
      setNote(view ? "" : emptyNote);
      if (view && select) useKb.getState().setSelection(view.hits);
      else if (view) useKb.getState().clearSelection();
    },
    [],
  );
  const showPicked = useCallback(
    (ids: string[], exact = false, select = true) => {
      const next = makeView("picked", "picked", ids, byId, neighbors);
      // a Home subgraph is shown as drawn: exactly its pages (no extra hop), replacing any earlier pick
      if (exact && next) setView({ ...next, shown: new Set(next.hits) }, "No such pages in the graph.", select);
      else setView(extendView(useGraphUi.getState().view, next), "No such pages in the graph.");
    },
    [byId, neighbors, setView],
  );
  const showMentions = useCallback(
    async (query: string) => {
      try {
        const res = await ds.search(query, 2000);
        setView(makeView("search", query, res.hits.map((h) => h.id), byId, neighbors), `No pages mention “${query}”.`);
      } catch (e) {
        setNote(`Search failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [ds, byId, neighbors, setView],
  );
  const clearView = useCallback(() => {
    useGraphUi.setState({ view: null });
    setNote("");
    useKb.getState().clearSelection();
    host.clearParams(["search", "pages", "scope"]);
  }, [host]);

  // ---- headline views: a story, plus its seed view (Thesis) or tool panel (Explore); the URL carries `view`
  /** the view id this screen applied last: the URL echo of a pill click must not apply it a second time */
  const lastView = useRef("");
  const applyView = useCallback(
    (id: string, fromUrl = false) => {
      const st = storyById(id);
      if (!st) return;
      const g = useGraphUi.getState();
      g.applyStory(id);
      setNote("");
      if (st.seed) {
        // the seed and one hop out — but a view forces its pages past the type filter, so keep the hop to
        // the story's own types (otherwise a person's 900 blog posts would flood the thesis spine)
        const seed = st.seed.filter((s) => byId.has(s));
        const view = makeView("picked", st.headline?.label ?? st.name, seed, byId, neighbors);
        const types = new Set<string>(st.types ?? []);
        useGraphUi.setState({
          view: view ? { ...view, shown: new Set([...view.shown].filter((id) => view.hits.has(id) || types.has(byId.get(id)?.type ?? ""))) } : null,
        });
      }
      useKb.getState().clearSelection();
      if (st.tool && storyOffered(st)) {
        const ex = useExperiments.getState();
        if (st.tool.flag && !ex.on.has(st.tool.flag)) ex.toggle(st.tool.flag);
        useGraphUi.setState({ flyout: st.tool.id, railOpen: false });
      } else if (g.flyout && TOOLS.some((t) => t.id === g.flyout)) {
        useGraphUi.setState({ flyout: null });
      }
      g.fit();
      lastView.current = id;
      if (!fromUrl) host.setParams({ view: id, search: undefined, pages: undefined, scope: undefined });
    },
    [byId, neighbors, host],
  );

  // the switcher's views are the pinned panel's cards; a pick applies like a card click
  const calmViews = useMemo<ViewCard[]>(() => viewCards(model.nodes), [model.nodes]);
  const pickView = useCallback((card: ViewCard) => void applySpecV1(card.spec, { applyView, showPicked }), [applyView, showPicked]);

  // ---- deep links: ?focus ?select ?search ?pages ?scope ?layer, applied once per distinct value
  const applied = useRef("");
  /** a snapshot's default view (`KB_EMBEDDED.home.view`) stands in for a missing `?view=` on the first pass only */
  const homeViewTried = useRef(false);
  useEffect(() => {
    const key = JSON.stringify([search.focus, search.select, search.search, search.pages, search.scope, search.layer, search.raw, search.view]);
    if (applied.current === key) return;
    applied.current = key;
    const view = homeViewTried.current ? (search.view && storyKnown(search.view) ? search.view : undefined) : initialView(search);
    homeViewTried.current = true;
    if (view && view !== lastView.current) applyView(view, true);
    if (search.raw === "1" && dsKind !== "embedded") useLayer.getState().setRaw(true);
    if (search.layer && (PAGE_LAYERS as string[]).includes(search.layer)) {
      useGraphUi.setState({ shownTypes: new Set<string>(LAYER_TYPES[search.layer as Layer]) });
    }
    if (search.search) void showMentions(search.search);
    else if (search.pages) showPicked(parsePages(search.pages), search.from === "home");
    else if (search.scope) {
      const slug = search.scope;
      void ds
        .getScope(slug)
        .then((d) => setView(makeView("scope", slug, scopeIds(slug, d.projection), byId, neighbors), `Scope ${slug} has no pages in the graph.`))
        .catch((e) => setNote(`Could not load scope ${slug}: ${e instanceof Error ? e.message : String(e)}`));
    }
    if (search.select) useKb.getState().setSelection(parsePages(search.select).filter((id) => byId.has(id)));
    // a Home subgraph is fitted whole by the canvas (refit on a new view); zooming onto the focus would crop it
    if (search.focus && byId.has(search.focus) && !(search.from === "home" && search.pages)) useGraphUi.getState().requestFocus(search.focus);
  }, [search, ds, dsKind, byId, neighbors, showMentions, showPicked, setView, applyView]);

  // ?tool=<id> opens that tool once (links into the folded Relations and Scopes screens land here)
  useEffect(() => {
    if (search.tool) useGraphUi.setState({ flyout: search.tool, railOpen: false });
  }, [search.tool]);

  // ---- actions shared by the menu, the inspector, the finder and the keyboard
  const openReader = useCallback((id: string) => useGraphUi.setState((s) => ({ readerSlug: id, readerSet: s.readerSet.includes(id) ? s.readerSet : [] })), []);
  const readerStep = useMemo<ReaderStep | undefined>(() => {
    const at = ui.readerSlug ? ui.readerSet.indexOf(ui.readerSlug) : -1;
    if (at < 0 || ui.readerSet.length < 2) return undefined;
    return {
      index: at + 1,
      total: ui.readerSet.length,
      go: (d) => {
        const next = ui.readerSet[at + d];
        if (next) useGraphUi.setState({ readerSlug: next });
      },
    };
  }, [ui.readerSlug, ui.readerSet]);
  const focus = useCallback((id: string, zoom = true) => useGraphUi.getState().requestFocus(id, zoom), []);
  const closePanels = useCallback(() => {
    useGraphUi.setState({ readerSlug: null, detailsOpen: false });
  }, []);
  const selected = useMemo(() => [...selection].map((id) => byId.get(id)).filter((n): n is GNode => !!n), [selection, byId]);
  // a timeline is offered only to a library whose sources carry dates (./arrange)
  const datedLibrary = useMemo(() => libraryHasDates(model.nodes), [model]);
  // a link's `look` (arrangement, icon set, look, colours, theme) is put on screen once, when the link opens; it then
  // leaves the address, so a reload keeps whatever the reader has chosen since
  const lookParam = search.look;
  const lookApplied = useRef<string | null>(null);
  useEffect(() => {
    if (!lookParam || lookApplied.current === lookParam) {
      if (!lookParam) lookApplied.current = null;
      return;
    }
    lookApplied.current = lookParam;
    applyLook(parseLook(lookParam));
    host.clearParams(["look"]);
  }, [lookParam, host]);
  // linked pages that are not drawn (their type is switched off, a filter hides them): the selection says how many
  const hiddenNear = useMemo(() => (selection.size ? neighboursOf(selection, neighbors, (m) => byId.has(m) && !visible.has(m)) : []), [selection, neighbors, byId, visible]);
  const showHiddenNear = useCallback(() => {
    if (!hiddenNear.length) return;
    useGraphUi.setState((s) => ({ revealed: new Set([...s.revealed, ...hiddenNear]) }));
    useLayer.getState().pushExpansion(hiddenNear);
    useShellStore.getState().say(`Added ${hiddenNear.length} linked page${hiddenNear.length === 1 ? "" : "s"}.`);
  }, [hiddenNear]);
  const lookLink = useCallback(() => new URL(host.href("/graph", { look: lookText(currentLook()) }), window.location.origin).toString(), [host]);
  // ---- three things to do with the graph as it stands (the Arrange menu, the slash commands)
  // Surprise me: a page picked at random goes in the middle, its links in rings around it (Orbit)
  const surprise = useCallback(() => {
    const st = useGraphUi.getState();
    const id = surprisePick([...visible].filter((v) => byId.get(v)?.layer !== "artifact"), (v) => (neighbors.get(v) ?? []).filter((m) => visible.has(m)).length, st.arrangeCentre);
    if (!id) return useShellStore.getState().say("No page here has links to orbit.");
    useKb.getState().setSelection([id]);
    st.set({ arrange: "orbit", arrangeCentre: id });
    // a view that places the pages itself (the meaning map, Citations) keeps them: the page is found and framed
    if (st.arrangeRest) focus(id);
    const page = byId.get(id);
    useShellStore.getState().say(`Orbiting ${page ? shortTitle(page, "short") : id}.`);
  }, [visible, byId, neighbors, focus]);
  const grow = useCallback(() => useGrow.getState().start(), []);
  const growOn = useGrow((g) => g.on);
  const picture = useCallback(() => {
    const st = useGraphUi.getState();
    const name = ARRANGE_OPTIONS.find((o) => o.id === st.arrange)?.label ?? "Web";
    // a replay's picture says where the replay stands
    const g = useGrow.getState();
    const pages = g.on ? g.shown : visible.size;
    const made = canvas.current?.picture([name, g.on && !g.done && g.moment, `${pages} page${pages === 1 ? "" : "s"}`].filter(Boolean).join(", "));
    const tell = (ok: boolean) => useShellStore.getState().say(ok ? "Picture saved to your downloads." : "Could not save a picture of the graph.");
    if (!made) return tell(false);
    void savePicture(made, pictureName(st.arrange)).then(tell);
  }, [visible]);
  // a number key chooses an arrangement, in the order the Arrange menu lists them
  const arrangeByKey = useCallback(
    (key: string) => {
      const id = arrangeOfKey(key);
      if (!id || (ARRANGE_DATED.has(id) && !datedLibrary)) return false;
      chooseArrange(id);
      return true;
    },
    [datedLibrary],
  );
  // the same, as slash commands
  const arrangeChoices = useMemo(
    () => ARRANGE_OPTIONS.filter((o) => !ARRANGE_DATED.has(o.id) || datedLibrary).map((o) => ({ id: o.id, name: o.label, key: arrangeKey(o.id), run: () => chooseArrange(o.id) })),
    [datedLibrary],
  );
  const graphExtras = useMemo(
    () => [
      { id: "surprise", label: "Surprise me", icon: "surprise" as const, keywords: "random lucky orbit page", run: surprise },
      ...(datedLibrary ? [{ id: "grow", label: "Watch it grow", icon: "play" as const, keywords: "replay play history time order animation", run: grow }] : []),
      { id: "picture", label: "Save a picture", icon: "picture" as const, keywords: "image png screenshot download export", run: picture },
    ],
    [surprise, grow, picture, datedLibrary],
  );
  // ---- the artifact layer: a double click steps inside an artifact (or opens its code), a page opens as ever
  const isArtifact = useCallback((id: string) => byId.get(id)?.layer === "artifact", [byId]);
  const sceneView = scene && art?.code ? art.ix.views.find((v) => v.id === art.code) : undefined;
  const canDrill = useCallback((id: string) => !!art && drillable(art.ix, sceneView, id), [sceneView, art]);
  const openArtifact = useCallback(
    (id: string) => {
      if (canDrill(id)) return art?.go(art.code, id);
      const href = art && permalink(art.ix.graph, art.ix.byId.get(id));
      if (href) window.open(href, "_blank", "noreferrer");
    },
    [art, canDrill],
  );
  const pagesBySlug = useMemo(() => new Map((art?.pages.nodes ?? []).map((n) => [n.slug ?? n.id, n] as const)), [art?.pages]);
  /** a page from an artifact card: on the concept graph, selected and in view */
  const showPage = useCallback(
    (slug: string) => {
      const page = pagesBySlug.get(slug);
      if (!page) return;
      if (byId.has(page.id)) {
        useKb.getState().setSelection([page.id]);
        return focus(page.id);
      }
      leaveArtifacts();
      art?.go(null);
      window.setTimeout(() => {
        useKb.getState().setSelection([page.id]);
        focus(page.id);
      }, 120);
    },
    [pagesBySlug, byId, art, focus],
  );
  const oneArtifact = selected.length === 1 && selected[0]!.layer === "artifact" ? selected[0]!.id : null;
  const citesCode = !scene && art && selected.length === 1 ? citedByPage(art.ix, selected[0]!.slug ?? selected[0]!.id) : null;
  // the edges kept on the canvas, whose pages are among the selected
  const keptLinks = useEdgeSelect((s) => s.shown);
  const closeMenu = useCallback(() => setMenu(null), []);
  // node menu: draw what is one link away in one layer, concepts or sources, and not on the canvas yet. It starts from
  // the page, or from the whole selection when the page is part of it; the Selection panel's Collapse takes it back.
  const growBy = useCallback(
    (id: string, layer: "concept" | "source") => {
      const picked = useKb.getState().selection;
      const from = picked.has(id) && picked.size > 1 ? [...picked] : [id];
      const found = neighboursOf(from, neighbors, (m) => byId.get(m)?.layer === layer && !visible.has(m));
      const what = layer === "concept" ? "concept" : "source";
      // the shell's own line says it; the old bar's note carries a "Clear view" button that would drop the view
      const tell = (text: string) => useShellStore.getState().say(text);
      if (!found.length) {
        tell(`No more ${what}s to add: all of them are drawn.`);
        return;
      }
      useGraphUi.setState((s) => ({ revealed: new Set([...s.revealed, ...found]) }));
      useLayer.getState().pushExpansion(found);
      tell(`Added ${found.length} ${what}${found.length === 1 ? "" : "s"}.`);
    },
    [neighbors, byId, visible],
  );

  // the empty-space menu closes like any menu: Escape (even from the search line) or a press outside it
  const bgMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!bgMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBgMenu(null);
    };
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Node && bgMenuRef.current?.contains(e.target))) setBgMenu(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [bgMenu]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const st = useGraphUi.getState();
      if (e.key === "Escape") {
        if (isTyping(e.target)) return;
        // a replay closes first, and that press closes nothing else
        if (useGrow.getState().on) useGrow.getState().stop();
        else if (st.readerSlug) st.set({ readerSlug: null });
        else if (st.detailsOpen) st.set({ detailsOpen: false });
        else if (st.flyout) st.set({ flyout: null });
        else if (useKb.getState().selection.size) useKb.getState().clearSelection();
        return;
      }
      if (isTyping(e.target)) return;
      const onButton = e.target instanceof HTMLElement && e.target.matches("button, a, summary");
      if (e.key === " " && !onButton) {
        e.preventDefault();
        const el = document.getElementById(FINDER_ID) as HTMLInputElement | null;
        if (el) {
          el.value = "";
          el.focus();
        }
      } else if (e.key === "/") {
        e.preventDefault();
        document.getElementById(FINDER_ID)?.focus();
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        st.fit();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        canvas.current?.zoomBy(1.25);
      } else if (e.key === "-") {
        e.preventDefault();
        canvas.current?.zoomBy(1 / 1.25);
      } else if (!e.shiftKey && arrangeByKey(e.key)) {
        // (also with a button in focus, where a digit means nothing else: the Arrange button after a choice)
        e.preventDefault();
      } else if ((e.key === "e" || e.key === "E") && useKb.getState().selection.size === 1) {
        host.openPage([...useKb.getState().selection][0] as string);
      } else if (e.key === "Backspace" && art?.scene && art.scene.crumbs.length > 2) {
        // one step up the drilled path
        art.go(art.code, art.scene.crumbs[art.scene.crumbs.length - 2]!.id);
      }
      const tool = TOOLS.find((t) => t.shortcut === e.key && toolOn(t, useExperiments.getState().on));
      if (tool) st.openFlyout(tool.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [host, art, arrangeByKey]);

  const toolContext = useMemo<GraphToolContext>(
    () => ({
      model,
      byId,
      visible,
      selection,
      select: (ids, opts) => {
        const list = [...ids].filter((id) => byId.has(id));
        const kb = useKb.getState();
        kb.setSelection(opts?.additive ? [...kb.selection, ...list] : list);
      },
      clearSelection: () => useKb.getState().clearSelection(),
      focus,
      screenOf: (id) => canvas.current?.screenOf(id) ?? null,
      openReader,
    }),
    [model, byId, visible, selection, focus, openReader],
  );

  // flag chat-full: the composer completes @pages from this graph. While the chat is full a click on a node opens its page
  // in the viewer below the graph, and a double click hands it to the composer as @page
  const chatOn = useFlag("chat-full");
  useEffect(() => {
    if (!chatOn) return;
    useChatFull.getState().setPages(model.nodes.map((n) => ({ id: n.id, title: n.title || n.id })));
    return () => useChatFull.getState().setPages([]);
  }, [chatOn, model]);
  const railColors = useMemo(() => {
    const seen = new Set<string>();
    for (const n of model.nodes) {
      seen.add(swatchColor(n, ui.colorBy));
      if (seen.size >= 5) break;
    }
    return [...seen];
  }, [model, ui.colorBy]);

  const menuNode = menu ? byId.get(menu.id) : undefined;
  const reader = ui.readerSlug ? byId.get(ui.readerSlug) : undefined;
  const showDetails = ui.detailsOpen && selected.length > 0 && !oneArtifact;
  // Details docks to the left edge, clear of the legend, the type strip and the page it describes; a panel already on
  // that side (the chat, the label rail, a tool's panel) keeps it in its old corner, and so does a phone, where a card
  // at the left edge would cover the whole graph (there it stays the sheet at the bottom)
  const detailsDock = wide && !sparkOpen && !fullChat && !ui.railOpen && !ui.flyout;
  const selectedKey = selected.map((n) => n.id).join("|");
  useEffect(() => {
    if (!showDetails || !detailsDock) return;
    // a selected page the card now covers (its dot, or the name centred on it) glides out from under it, with its
    // neighbourhood
    const t = window.setTimeout(() => {
      const card = document.querySelector('[data-dock="details"]')?.getBoundingClientRect();
      if (!card?.width) return;
      const ids = selectedKey.split("|").filter(Boolean);
      const covered = ids.some((id) => {
        const at = canvas.current?.screenOf(id);
        return !!at && at.x < card.right + DETAILS_NAME_AIR && at.y > card.top - 28 && at.y < card.bottom + 28;
      });
      if (covered) canvas.current?.frameAround(ids);
    }, 80);
    return () => window.clearTimeout(t);
  }, [showDetails, detailsDock, selectedKey]);

  return (
    <HostContext.Provider value={host}>
      <div className="kb-canvas absolute inset-0" data-testid="graph-area">
      {/* the full chat leaves the canvas the top of the right pane */}
      <div className="absolute" style={fullChat ? { left: chatPanelWidth(true, false, undefined, paneW), right: 0, top: 0, bottom: viewerShown ? `${viewerH}%` : 0 } : { inset: 0 }}>
      <GraphCanvas
        ref={canvas}
        model={model}
        byId={byId}
        neighbors={neighbors}
        visible={visible}
        sourcesView={subjectOf(schema, shownTypes) === "sources"}
        imp={imp}
        types={schema.types}
        className="absolute inset-0"
        onOpenMenu={(id, x, y) => (isArtifact(id) ? undefined : setMenu({ id, x, y }))}
        onBackgroundContext={(x, y) => {
          closeMenu();
          closePanels();
          useKb.getState().clearSelection();
          setBgMenu({ x, y });
        }}
        onClickNode={fullChat ? (id) => (isArtifact(id) ? undefined : openReader(id)) : undefined}
        onOpenReader={(id) => (isArtifact(id) ? openArtifact(id) : fullChat ? useChatFull.getState().mentionPage(id, byId.get(id)?.title || id) : openReader(id))}
        onOpenPile={(format) => useLayer.getState().openDrawer({ kind: "format", format })}
      />
      </div>
      {drawsEdges && !model.links.length && (
        <p className="pointer-events-none absolute inset-x-0 top-1/2 z-[5] mx-auto max-w-sm -translate-y-1/2 px-4 text-center text-sm text-muted-foreground" data-testid="no-citation-links">
          This knowledge base has no citation links yet. Fetch them with the citations command, or switch the view back to Concepts.
        </p>
      )}
      {outside.length > 0 && (
        <OutsideGroup nodes={outside} colorBy={ui.colorBy} noun="papers" empty={!model.links.length} onShow={() => useGraphUi.setState({ quick: { ...ui.quick, connected: 0 } })} />
      )}
      {/* the search line and the corner controls share one frame: it narrows while the side reader is open, so the
          reader never covers them (the full chat folds the whole frame away with its right pane: the graph is not on show) */}
      <div
        className="pointer-events-none absolute top-0 transition-[left,right] duration-200 motion-reduce:transition-none"
        hidden={foldedChat}
        style={{
          left: fullChat ? chatPanelWidth(true, false, undefined, paneW) : sparkOpen ? sparkPanelW : 0,
          right: reader && !fullChat ? "min(34rem, 100%)" : 0,
          bottom: fullChat && viewerShown ? `${viewerH}%` : 0,
        }}
      >
        <HeaderFold />
        <GraphShell
          nodes={model.nodes}
          links={model.links}
          drawnBase={baseDrawn}
          onScreen={visible}
          byId={byId}
          colorBy={ui.colorBy}
          onFocus={(id) => (visible.has(id) ? focus(id) : showPicked([id]))}
          onRead={openReader}
          onShowExact={(ids, o) => showPicked(ids, true, o?.select ?? true)}
          shownTypes={shownTypes}
          onSubject={(s) => applySubject(s, schema, shownTypes)}
          healthWord={healthOn}
          onFit={() => ui.fit()}
          onZoom={(f) => canvas.current?.zoomBy(f)}
          onReheat={() => canvas.current?.reheat()}
          onRefresh={onRefresh}
          setParams={host.setParams}
          top={shellTop}
          views={calmViews}
          onPickView={pickView}
          arranges={arrangeChoices}
          extras={graphExtras}
        />
        <EmbeddingLayer nodes={model.nodes} neighbors={neighbors} />
        <Corners nodes={model.nodes} relationKinds={relationKinds} relationCounts={relationCounts} visible={visible} schema={schema} shownTypes={shownTypes} stats={stats} host={host} applyView={applyView} showPicked={showPicked} />
        <ArrangeControl dated={datedLibrary} link={lookLink} onSurprise={surprise} onGrow={grow} onPicture={picture} />
        {/* the replay's bar, bottom centre like a player's, above the page-type strip and the corner buttons */}
        {growOn && (
          <div className="pointer-events-none absolute inset-x-0 z-20 flex justify-center" style={{ bottom: EDGE + BUTTON + 8 }}>
            <GrowBar />
          </div>
        )}
        <RimList byId={byId} colorBy={ui.colorBy} />
        {healthView && <HealthLayer nodes={model.nodes} neighbors={neighbors} byId={byId} />}
      </div>
      {((ui.view && !layerView) || note) && (
        <div className={cn("pointer-events-auto absolute left-1/2 z-10 flex max-w-[min(28rem,calc(100%-8rem))] -translate-x-1/2 items-center gap-2 rounded-lg border bg-card px-2.5 py-1 text-xs shadow-[var(--shadow)]", "top-32")} role="status">
          <span className="min-w-0 truncate">
            {ui.view && !layerView ? (
              <>
                <b>{ui.view.hits.size}</b>{" "}
                {ui.view.kind === "search"
                  ? `page${ui.view.hits.size === 1 ? "" : "s"} mentioning “${ui.view.label}”`
                  : ui.view.kind === "scope"
                    ? `pages in ${ui.view.label}`
                    : ui.story && storyById(ui.story)?.seed
                      ? `pages on the ${ui.view.label.toLowerCase()} spine`
                      : `picked page${ui.view.hits.size === 1 ? "" : "s"}`}{" "}
                {ui.view.shown.size > ui.view.hits.size && <span className="text-muted-foreground">+ neighbours</span>}
              </>
            ) : (
              note
            )}
          </span>
          <button type="button" className="shrink-0 rounded px-1 hover:bg-accent" aria-label="Clear view" onClick={clearView}>
            ×
          </button>
        </div>
      )}
      <Panels
        onReheat={() => canvas.current?.reheat()}
        onRefresh={onRefresh}
        refreshing={refreshing}
        stats={stats}
        toolContext={toolContext}
      />
      {ui.railOpen && <LabRail imp={imp} selected={selected} className={cn("absolute bottom-[66px] left-3.5 top-[66px] z-20", wide ? "w-72" : "w-[min(20rem,calc(100%-2rem))]")} />}
      {/* the hover card is the quick peek; the inspector and the reader are where a page is read, so it yields to them */}
      {!ui.railOpen && !showDetails && !reader && <HoverCard byId={byId} className="absolute bottom-[66px] left-3.5 z-20" />}
      {bgMenu && (
        <div
          ref={bgMenuRef}
          role="menu"
          aria-label="Graph"
          className="pointer-events-auto fixed z-50 min-w-40 rounded-lg border bg-popover p-1 text-sm shadow-[var(--shadow)]"
          style={{ left: bgMenu.x, top: bgMenu.y }}
          onMouseLeave={() => setBgMenu(null)}
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-accent"
            title="Push the pages around this point apart, gently; the layout settles and stays"
            onClick={() => {
              canvas.current?.spreadAt(bgMenu.x, bgMenu.y);
              setBgMenu(null);
            }}
          >
            Spread here
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-accent"
            onClick={() => {
              ui.set({ fitTick: ui.fitTick + 1 });
              setBgMenu(null);
            }}
          >
            Fit to view
          </button>
        </div>
      )}
      {art && <ArtifactBar ix={art.ix} code={scene ? art.code : null} crumbs={scene?.crumbs ?? []} hidden={scene?.hidden ?? 0} onGo={(to, at) => {
        if (!to && inArtifacts()) leaveArtifacts();
        art.go(to, at);
      }} />}
      {art && oneArtifact && (
        <ArtifactCard ix={art.ix} id={oneArtifact} pages={pagesBySlug} canDrill={canDrill(oneArtifact)} onDrill={(id) => art.go(art.code, id)} onPage={showPage} onClear={() => useKb.getState().clearSelection()} />
      )}
      {selected.length > 0 && !showDetails && !reader && !oneArtifact && (
        <div data-tour="graph-selection" className={cn("pointer-events-auto absolute left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-card px-3 py-1 text-sm shadow-[var(--shadow)]", art ? "bottom-32" : "bottom-14 [.gt-active_&]:bottom-24")}>
          <span>
            {selected.length === 1 ? (selected[0]?.title || selected[0]?.id) : `${selected.length} selected`}
            {keptLinks > 0 && ` · ${keptLinks} link${keptLinks === 1 ? "" : "s"}`}
          </span>
          {hiddenNear.length > 0 && (
            <Button size="sm" variant="ghost" title="Pages it links to that are not drawn now: their type is switched off, or a filter hides them" onClick={showHiddenNear}>
              Show {hiddenNear.length} hidden
            </Button>
          )}
          <Button size="sm" variant="ghost" title="Glide to this page and the pages it links to" onClick={() => canvas.current?.frameAround(selected.map((n) => n.id))}>
            Zoom
          </Button>
          <Button size="sm" variant="ghost" onClick={() => ui.set({ detailsOpen: true })}>
            Details
          </Button>
          {caps.ask && (
            <Button size="sm" variant="ghost" onClick={() => useChatDock.getState().ask(askAbout(selected))}>
              Ask
            </Button>
          )}
          {citesCode && citesCode.facts > 0 && (
            <Button
              size="sm"
              variant="ghost"
              title={`This page cites ${citesCode.facts} fact${citesCode.facts === 1 ? "" : "s"} about ${citesCode.nodes.length} artifact${citesCode.nodes.length === 1 ? "" : "s"}: see them in the Evidence view`}
              onClick={() => {
                const id = selected[0]!.id;
                art?.go(EVIDENCE);
                window.setTimeout(() => useKb.getState().setSelection([id]), 120);
              }}
            >
              Code ({citesCode.facts})
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => useKb.getState().clearSelection()}>
            Clear
          </Button>
        </div>
      )}
      {showDetails && (
        <Inspector
          nodes={selected}
          byId={byId}
          neighbors={neighbors}
          colorBy={ui.colorBy}
          revealed={ui.revealed}
          pageHref={host.pageHref}
          onClose={() => ui.set({ detailsOpen: false })}
          onClear={() => useKb.getState().clearSelection()}
          onFocus={focus}
          onRead={openReader}
          onToggleSources={(ids) => ui.toggleReveal(ids)}
          relations={relations}
          clearOfEdge
          clearOfCorner
          dock={detailsDock ? "left" : undefined}
        />
      )}
      {reader && !fullChat && <SideReader slug={reader.slug ?? reader.id} kb={host.foreignKb?.(reader.id)} title={reader.title || reader.id} pageHref={host.pageHref(reader.id)} onClose={() => ui.set({ readerSlug: null, readerSet: [] })} step={readerStep} />}
      {menu && menuNode && (
        <NodeMenu
          node={menuNode}
          x={menu.x}
          y={menu.y}
          colorBy={ui.colorBy}
          onClose={closeMenu}
          ctx={{
            openReader,
            openPage: host.openPage,
            openDetails: (id) => {
              if (!useKb.getState().selection.has(id)) useKb.getState().setSelection([id]);
              useGraphUi.setState({ detailsOpen: true });
            },
            addConcepts: (id) => growBy(id, "concept"),
            addSources: (id) => growBy(id, "source"),
          }}
        />
      )}
      <SparkPanelHost scope={search.scope} />
      {fullChat && !foldedChat && (
        <>
          {viewerShown && (
            <div className="absolute bottom-0 right-0 z-30" style={{ width: paneWidth(paneW), height: `${viewerH}%` }}>
              {/* the viewer's top edge: drag it up or down to share the pane with the graph */}
              <DragEdge
                label="Resize the page viewer"
                axis="y"
                testId="viewer-resize"
                start={viewerH}
                onDrag={(d, h0) => {
                  const pane = document.querySelector<HTMLElement>("[data-testid=graph-screen]")?.clientHeight || window.innerHeight;
                  useChatFull.getState().setViewerH(h0 - (d / pane) * 100);
                }}
              />
              {/* only a page: its own X closes the viewer and the graph takes the whole pane again */}
              <ChatExplorer byId={byId} slug={ui.readerSlug!} pageHref={(slug) => host.pageHref(slug)} onClose={() => ui.set({ readerSlug: null })} />
            </div>
          )}
          {/* the edge between chat and graph: drag it to give either side more room (double click resets) */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the chat and the graph"
            tabIndex={0}
            data-testid="pane-resize"
            className="pointer-events-auto absolute inset-y-0 z-[41] w-2 -translate-x-1/2 cursor-col-resize after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2 after:bg-transparent after:transition-colors hover:after:bg-ring focus-visible:outline-none focus-visible:after:bg-ring"
            style={{ left: chatPanelWidth(true, false, undefined, paneW) }}
            onDoubleClick={() => useChatFull.getState().setPaneW(null)}
            onKeyDown={(e) => {
              const box = e.currentTarget.parentElement!.getBoundingClientRect();
              const cur = paneW ?? box.right - e.currentTarget.getBoundingClientRect().left;
              if (e.key === "ArrowLeft") useChatFull.getState().setPaneW(clampPane(cur + 24, box.width));
              else if (e.key === "ArrowRight") useChatFull.getState().setPaneW(clampPane(cur - 24, box.width));
            }}
            onPointerDown={(e) => {
              e.preventDefault();
              const box = e.currentTarget.parentElement!.getBoundingClientRect();
              const move = (ev: PointerEvent) => useChatFull.getState().setPaneW(clampPane(box.right - ev.clientX, box.width));
              const up = () => {
                window.removeEventListener("pointermove", move);
                window.removeEventListener("pointerup", up);
                window.removeEventListener("pointercancel", up);
                document.body.style.cursor = "";
              };
              document.body.style.cursor = "col-resize";
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", up);
              window.addEventListener("pointercancel", up);
            }}
          />
        </>
      )}
      {foldedChat && <ChatRail colors={railColors} />}
      {visibleTools.map((t) => (
        <div key={t.id}>{t.overlay?.(toolContext)}</div>
      ))}
      </div>
    </HostContext.Provider>
  );
}

