import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { DataSourceProvider, type DataSource } from "@/api";
import { withFlag } from "@/flags/testing";
import { mockDataSource } from "@/test/datasource";
import { sampleNodes, sampleSnapshot } from "../fixtures";
import { GraphScreen, type GraphHost } from "../GraphScreen";
import { visibleItems } from "../menu";
import { DEFAULT_PREFS, useGraphUi } from "../store";
import { nearTarget, type NearFile } from "./model";
import { useNear } from "./store";

// jsdom has no canvas: stand in for force-graph with a chainable no-op instance.
vi.mock("force-graph", () => {
  const getters: Record<string, (args: unknown[]) => unknown> = {
    zoom: (a) => (a.length ? undefined : 1),
    centerAt: (a) => (a.length ? undefined : { x: 0, y: 0 }),
    graphData: (a) => (a.length ? undefined : { nodes: [], links: [] }),
    d3Force: () => ({ strength: () => {}, distance: () => {} }),
    screen2GraphCoords: () => ({ x: 0, y: 0 }),
    graph2ScreenCoords: () => ({ x: 0, y: 0 }),
  };
  const make = () => {
    const inst: Record<string, unknown> = {};
    const proxy: unknown = new Proxy(inst, {
      get: (_t, name: string) => (name === "_destructor" ? () => {} : (...args: unknown[]) => (name in getters ? getters[name]?.(args) ?? proxy : proxy)),
    });
    return proxy;
  };
  return { default: () => () => make() };
});
vi.mock("@/components/Markdown", () => ({ Markdown: ({ children }: { children: string }) => <div data-testid="md">{children}</div> }));

const host: GraphHost = {
  openPage: vi.fn(),
  pageHref: (s, kb) => `/app/pages/${s}${kb ? `?kb=${kb}` : ""}`,
  clearParams: vi.fn(),
  setParams: vi.fn(),
  go: vi.fn(),
  href: (to) => `/app${to}`,
};

function wrap(ds: DataSource, ui: ReactNode) {
  return (
    <DataSourceProvider source={ds}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>
    </DataSourceProvider>
  );
}

const hit = (kb: string, slug: string, sim: number) => ({ kb, slug, title: slug.replace(/-/g, " "), type: "concept", sim });
/** the near file of knowledge base `kb`: its first page is close to a page of `mine` (the app's own) and one of `third` */
const fileOf = (kb: string): NearFile => ({
  kb,
  k: 10,
  floor: 0.65,
  kbs: { mine: { name: "My KB" }, third: { name: "Third KB" }, other: { name: "Other KB" } },
  pages: { "topic-learning-theory": [hit(kb === "mine" ? "other" : "mine", "my-page", 0.9), hit("third", "their-page", 0.8)] },
});
const page = sampleNodes[0]!;

function source(over: Partial<DataSource> = {}) {
  const getNeighbours = vi.fn(async (o?: { kb?: string }) => fileOf(o?.kb ?? "mine"));
  const kbs = (ids: string[]) => ids.map((id) => ({ id, name: `${id} KB`, active: id === "mine" }));
  const ds = {
    ...mockDataSource({
      getGraph: async (o?: { kbs?: string[] }) => sampleSnapshot({ kbs: kbs(o?.kbs ?? ["mine"]) } as never),
      getNeighbours: getNeighbours as never,
      listKbs: (async () => ({ bases_dir: "", active: "mine", kbs: kbs(["mine", "other", "third"]) })) as never,
      ...over,
    }),
    kind: "http",
  } as DataSource;
  return { ds, getNeighbours };
}

/** the screen has asked for its graph and drawn it */
const settled = async () => {
  await waitFor(() => expect(document.body.querySelector("[data-testid]")).not.toBeNull());
  await new Promise((r) => setTimeout(r, 50));
};

beforeEach(() => {
  localStorage.clear();
  useNear.setState({ home: null, panel: false, listFor: null, seeds: [], expanded: [], global: false });
  useGraphUi.setState({ ...DEFAULT_PREFS, shownTypes: undefined });
});

describe("whose neighbours the graph offers", () => {
  it("the server's own, the one knowledge base viewed, nobody's with several or none", () => {
    expect(nearTarget([])).toBe("");
    expect(nearTarget(["other"])).toBe("other");
    expect(nearTarget(["other", "third"])).toBeNull();
    expect(nearTarget([], true)).toBeNull();
  });
});

describe("neighbour knowledge bases on the graph screen", () => {
  it("flag graph.all-kbs off: nothing is asked and nothing is offered", () =>
    withFlag("graph.all-kbs", false, async () => {
      const { ds, getNeighbours } = source();
      render(wrap(ds, <GraphScreen search={{}} host={host} />));
      await settled();
      expect(getNeighbours).not.toHaveBeenCalled();
      expect(screen.queryByTestId("near-toggle")).toBeNull();
      expect(visibleItems(page).map((i) => i.id)).not.toContain("near");
    }));

  it("offers them for the server's own knowledge base", () => withFlag("graph.all-kbs", true, async () => {
    const { ds, getNeighbours } = source();
    render(wrap(ds, <GraphScreen search={{}} host={host} />));
    expect(await screen.findByTestId("near-toggle")).toBeInTheDocument();
    expect(getNeighbours).toHaveBeenCalledWith(undefined);
    expect(useNear.getState().home?.kb).toBe("mine");
    expect(visibleItems(page).map((i) => i.id)).toContain("near");
  }));

  it("offers them for another knowledge base viewed read-only, from that one's near file", () =>
    withFlag("kb-view", true, () => withFlag("graph.all-kbs", true, async () => {
      const { ds, getNeighbours } = source();
      render(wrap(ds, <GraphScreen search={{ kbs: "other" }} host={host} />));
      expect(await screen.findByTestId("near-toggle")).toBeInTheDocument();
      expect(getNeighbours).toHaveBeenCalledWith({ kb: "other" });
      expect(getNeighbours).not.toHaveBeenCalledWith(undefined);
      expect(useNear.getState().home?.kb).toBe("other");
      const near = visibleItems(page).find((i) => i.id === "near")!;
      expect(near.enabled?.(page)).toBe(true);

      // the list: a page of the app's own knowledge base opens as its own page, any other read-only (`?kb=`)
      near.run(page, {} as never);
      const list = await screen.findByTestId("near-list");
      await waitFor(() => expect([...list.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/app/pages/my-page", "/app/pages/their-page?kb=third"]));

      // on the graph: the viewed knowledge base in the middle under its own name, the neighbours around it
      await userEvent.click(screen.getByRole("button", { name: "Show on the graph" }));
      await waitFor(() => expect(screen.getByTestId("near-kbs")).toHaveTextContent("2 pages of 2 knowledge bases on the graph"));
      expect(useNear.getState().seeds).toEqual([page.id]);
    })));

  it("stays off while several knowledge bases share the canvas, or when the file is another knowledge base's", () =>
    withFlag("kb-view", true, () => withFlag("graph.all-kbs", true, async () => {
      const several = source();
      const { unmount } = render(wrap(several.ds, <GraphScreen search={{ kbs: "other,third" }} host={host} />));
      await settled();
      expect(several.getNeighbours).not.toHaveBeenCalled();
      expect(screen.queryByTestId("near-toggle")).toBeNull();
      expect(visibleItems(page).map((i) => i.id)).not.toContain("near");
      unmount();

      const wrong = source({ getNeighbours: (async () => fileOf("mine")) as never });
      render(wrap(wrong.ds, <GraphScreen search={{ kbs: "other" }} host={host} />));
      await settled();
      await waitFor(() => expect(useNear.getState().home).toBeNull());
      expect(screen.queryByTestId("near-toggle")).toBeNull();
    })));
});
