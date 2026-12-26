import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { DataSourceProvider, type DataSource } from "@/api";
import { withFlag } from "@/flags/testing";
import { useKb } from "@/lib/store";
import { mockDataSource } from "@/test/datasource";
import { sampleSnapshot } from "./fixtures";
import { registerTypeMarks } from "./encoding/spec";
import { GraphScreen, type GraphHost } from "./GraphScreen";
import { useShellStore } from "./shell/shellStore";
import { DEFAULT_PREFS, useGraphUi } from "./store";
import { useGrow } from "./arrange/grow";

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
  pageHref: (s) => `/app/pages/${s}`,
  clearParams: vi.fn(),
  setParams: vi.fn(),
  go: vi.fn(),
  href: (to, search) => `/app${to}${search ? `?${new URLSearchParams(search)}` : ""}`,
};

function wrap(ds: DataSource, ui: ReactNode) {
  return (
    <DataSourceProvider source={ds}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>
    </DataSourceProvider>
  );
}

const withGraph = (o: Partial<DataSource> = {}) => mockDataSource({ getGraph: async () => sampleSnapshot(), ...o });

afterEach(() => registerTypeMarks([]));

beforeEach(() => {
  localStorage.clear();
  useKb.setState({ selection: new Set() });
  useGraphUi.setState({ ...DEFAULT_PREFS, story: "", shownTypes: undefined, predicate: null, shownDepths: null, search: "", rules: [], typeLabels: new Set(), view: null, revealed: new Set(), flyout: null, detailsOpen: false, readerSlug: null, focusRequest: null, fitTick: 0 });
});

describe("GraphScreen states", () => {
  it("shows loading, then the graph", async () => {
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    expect(screen.getByRole("status", { name: /loading graph/i })).toBeInTheDocument();
    expect(await screen.findByTestId("graph-stats")).toHaveTextContent("4 of 7 pages");
  });

  it("shows an error with retry", async () => {
    const getGraph = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(sampleSnapshot());
    render(wrap(withGraph({ getGraph }), <GraphScreen search={{}} host={host} />));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load the graph/i);
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByTestId("graph-stats")).toBeInTheDocument();
  });

  it("shows an empty state for an empty vault", () =>
    withFlag("screen.first-run", false, async () => {
      render(wrap(withGraph({ getGraph: async () => sampleSnapshot({ nodes: [], links: [], node_count: 0 }) }), <GraphScreen search={{}} host={host} />));
      expect(await screen.findByText(/no pages yet/i)).toBeInTheDocument();
    }));
});

describe("legend and filters", () => {

  it("the filter panel narrows by text, and Escape closes it", async () => {
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    act(() => useGraphUi.setState({ flyout: "filter" }));
    await userEvent.type(await screen.findByPlaceholderText("Slug or title…"), "margin");
    expect(screen.getByTestId("graph-stats")).toHaveTextContent("1 of 7 pages");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(document.body);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Filters" })).not.toBeInTheDocument();
  });
});

describe("deep links", () => {
  it("?pages= shows those pages and their neighbours as a view and selects them", async () => {
    render(wrap(withGraph(), <GraphScreen search={{ pages: "idea-margin" }} host={host} />));
    expect((await screen.findByText(/picked page/i)).closest('[role="status"]')).toHaveTextContent(/1 picked page\s*\+ neighbours/);
    await waitFor(() => expect([...useKb.getState().selection]).toEqual(["idea-margin"]));
    // idea-margin plus its neighbours (topic, paper, listed paper), drawn past the type filter
    expect(screen.getByTestId("graph-stats")).toHaveTextContent("4 of 7 pages");
    await userEvent.click(screen.getByRole("button", { name: /clear view/i }));
    expect(host.clearParams).toHaveBeenCalledWith(["search", "pages", "scope"]);
    expect(screen.getByTestId("graph-stats")).toHaveTextContent("3 of 7 pages");
  });

  it("?pages=&from=home shows exactly those pages (no extra hop) and keeps the select", async () => {
    render(wrap(withGraph(), <GraphScreen search={{ pages: "idea-margin", select: "idea-margin", focus: "idea-margin", from: "home" }} host={host} />));
    const chip = (await screen.findByText(/picked page/i)).closest('[role="status"]');
    expect(chip).toHaveTextContent("1 picked page");
    expect(chip).not.toHaveTextContent(/neighbours/);
    await waitFor(() => expect([...useKb.getState().selection]).toEqual(["idea-margin"]));
    expect(screen.getByTestId("graph-stats")).toHaveTextContent("1 of 7 pages");
  });

  it("?search= shows the pages that mention the query", async () => {
    const search = vi.fn(async () => ({ hits: [{ id: "jane-doe", title: "Jane", type: "person", score: 1, snippet: "" }], total: 1 }));
    render(wrap(withGraph({ search }), <GraphScreen search={{ search: "jane" }} host={host} />));
    expect(await screen.findByText(/mentioning/i)).toHaveTextContent("mentioning “jane”");
    expect(search).toHaveBeenCalledWith("jane", 2000);
  });

  it("?scope= shows the scope's pages", async () => {
    const getScope = vi.fn(async () => ({ slug: "scope-x", title: "X", why: "", maturity: "active", rows: [], projection: { hop0: ["idea-margin"], hop1: [], covered: [], hubs: [], themes: [], uncovered: [] } }));
    render(wrap(withGraph({ getScope }), <GraphScreen search={{ scope: "scope-x" }} host={host} />));
    expect(await screen.findByText(/pages in scope-x/i)).toBeInTheDocument();
  });

  it("?focus= asks for the page to be centred; ?layer= picks a layer's types", async () => {
    render(wrap(withGraph(), <GraphScreen search={{ focus: "topic-learning-theory", layer: "collection" }} host={host} />));
    await screen.findByTestId("graph-stats");
    expect(useGraphUi.getState().shownTypes).toEqual(new Set(["book", "notebook", "course", "series", "scope"]));
    expect(useGraphUi.getState().focusRequest?.id).toBe("topic-learning-theory");
  });
});

describe("selection, details, reader, menu", () => {
  it("a selection offers Details; the inspector has collapsed neighbours and See sources", async () => {
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    act(() => useKb.getState().setSelection(["idea-margin"]));
    await userEvent.click(await screen.findByRole("button", { name: "Details" }));
    const panel = await screen.findByRole("complementary", { name: "Selected page" });
    expect(within(panel).getByText("idea margin")).toBeInTheDocument();
    expect(panel.querySelectorAll("details")).toHaveLength(2);
    expect(panel.querySelector("details[open]")).toBeNull();
    const see = within(panel).getByRole("button", { name: /see sources \(2\)/i });
    await userEvent.click(see);
    expect(useGraphUi.getState().revealed.size).toBe(2);
    expect(within(panel).getByRole("button", { name: /hide sources \(2\)/i })).toBeInTheDocument();
    expect(screen.getByTestId("graph-stats")).toHaveTextContent("5 of 7 pages");
  });

  it("a selection says how many linked pages are not drawn, and brings them in", async () => {
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    act(() => useKb.getState().setSelection(["idea-margin"]));
    // its two papers are sources, which are off by default; its topic is drawn
    await userEvent.click(await screen.findByRole("button", { name: "Show 2 hidden" }));
    expect([...useGraphUi.getState().revealed].sort()).toEqual(["2019-fine-grained", "2020-listed-paper"]);
    expect(screen.getByTestId("graph-stats")).toHaveTextContent("5 of 7 pages");
    expect(screen.queryByRole("button", { name: /^Show \d+ hidden$/ })).toBeNull();
    // every linked page is drawn: nothing to offer
    act(() => useKb.getState().setSelection(["q-why-big-nets-work"]));
    expect(await screen.findByRole("button", { name: "Zoom" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Show \d+ hidden$/ })).toBeNull();
  });

  it("Details docks to the left edge, and keeps its old corner while a panel is open on that side", async () => {
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    act(() => useKb.getState().setSelection(["idea-margin"]));
    await userEvent.click(await screen.findByRole("button", { name: "Details" }));
    const panel = await screen.findByRole("complementary", { name: "Selected page" });
    expect(panel).toHaveAttribute("data-dock", "details");
    expect(panel.className).toMatch(/\bleft-3\.5\b/);
    act(() => useGraphUi.setState({ railOpen: true }));
    expect(screen.getByRole("complementary", { name: "Selected page" })).not.toHaveAttribute("data-dock");
    act(() => useGraphUi.setState({ railOpen: false, flyout: "filter" }));
    expect(screen.getByRole("complementary", { name: "Selected page" })).not.toHaveAttribute("data-dock");
  });

  it("on a phone Details stays the sheet at the bottom: a card at the left edge would cover the graph", async () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
      await screen.findByTestId("graph-stats");
      act(() => useKb.getState().setSelection(["idea-margin"]));
      await userEvent.click(await screen.findByRole("button", { name: "Details" }));
      expect(await screen.findByRole("complementary", { name: "Selected page" })).not.toHaveAttribute("data-dock");
    } finally {
      window.innerWidth = width;
    }
  });

  it("a link's look is put on screen once and then leaves the address, so a reload keeps later choices", async () => {
    const clearParams = vi.fn();
    const linked = { ...host, clearParams };
    const { rerender } = render(wrap(withGraph(), <GraphScreen search={{ look: "islands" }} host={linked} />));
    await screen.findByTestId("graph-stats");
    expect(useGraphUi.getState().arrange).toBe("islands");
    expect(clearParams).toHaveBeenCalledWith(["look"]);
    // the reader chooses another arrangement; the same link still in the address does not undo it
    act(() => useGraphUi.setState({ arrange: "shelves" }));
    rerender(wrap(withGraph(), <GraphScreen search={{ look: "islands" }} host={{ ...linked }} />));
    await screen.findByTestId("graph-stats");
    expect(useGraphUi.getState().arrange).toBe("shelves");
    expect(clearParams).toHaveBeenCalledTimes(1);
  });

  it("a number key chooses an arrangement, unless the reader is typing or the library has no dates for it", async () => {
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    await userEvent.keyboard("2");
    expect(useGraphUi.getState().arrange).toBe("islands");
    await userEvent.keyboard("8");
    expect(useGraphUi.getState().arrange).toBe("orbit");
    // the sample library carries no dates: the spiral's key does nothing, and neither does a key past the list
    await userEvent.keyboard("6");
    await userEvent.keyboard("9");
    expect(useGraphUi.getState().arrange).toBe("orbit");
    // typed into the search line, a digit is text
    await userEvent.click(screen.getByRole("combobox", { name: /search the graph/i }));
    await userEvent.keyboard("3");
    expect(useGraphUi.getState().arrange).toBe("orbit");
  });

  it("a number key works where the menu shows it: in the open list, and with the Arrange button in focus afterwards", async () => {
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    const opener = screen.getByRole("button", { name: /^Arrange: / });
    await userEvent.click(opener);
    await userEvent.keyboard("4");
    expect(useGraphUi.getState().arrange).toBe("shelves");
    expect(screen.queryByRole("menu", { name: "Arrange the pages" })).toBeNull();
    expect(screen.getByRole("button", { name: "Arrange: Shelves" })).toHaveFocus();
    await userEvent.keyboard("2");
    expect(useGraphUi.getState().arrange).toBe("islands");
  });

  it("Escape closes a replay first and nothing else, and the search line keeps its own Escape", async () => {
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    act(() => {
      useGraphUi.setState({ flyout: "filter" });
      useGrow.getState().start();
    });
    expect(screen.getByRole("group", { name: "Watch it grow" })).toBeInTheDocument();
    // in the search line, Escape is the line's
    await userEvent.click(screen.getByRole("combobox", { name: /search the graph/i }));
    await userEvent.keyboard("{Escape}");
    expect(useGrow.getState().on).toBe(true);
    // on the screen, the first press closes the replay and leaves the open panel; the next one closes the panel
    await userEvent.click(document.body);
    await userEvent.keyboard("{Escape}");
    expect(useGrow.getState().on).toBe(false);
    expect(useGraphUi.getState().flyout).toBe("filter");
    await userEvent.keyboard("{Escape}");
    expect(useGraphUi.getState().flyout).toBeNull();
  });

  it("Surprise me puts a linked page in the middle and selects it; a second press moves on", async () => {
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    const press = async () => {
      await userEvent.click(screen.getByRole("button", { name: /^Arrange: / }));
      await userEvent.click(within(screen.getByRole("menu", { name: "Arrange the pages" })).getByRole("menuitem", { name: "Surprise me" }));
      return useGraphUi.getState().arrangeCentre;
    };
    const first = await press();
    expect(first).toBeTruthy();
    expect(useGraphUi.getState().arrange).toBe("orbit");
    expect([...useKb.getState().selection]).toEqual([first]);
    expect(useShellStore.getState().notice?.text).toMatch(/^Orbiting .+\.$/);
    const second = await press();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect([...useKb.getState().selection]).toEqual([second]);
  });

  it("a library without dates is not offered the replay, and a picture that cannot be made says so", async () => {
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    await userEvent.click(screen.getByRole("button", { name: /^Arrange: / }));
    const menu = screen.getByRole("menu", { name: "Arrange the pages" });
    expect(within(menu).queryByRole("menuitem", { name: "Watch it grow" })).toBeNull();
    // jsdom draws no canvas, so there is nothing to save
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Save a picture" }));
    expect(useShellStore.getState().notice?.text).toBe("Could not save a picture of the graph.");
  });

  it("Read opens the side reader with the page text; Esc closes it", async () => {
    const getPage = vi.fn(async () => ({ card: { title: "Idea margin", id: "idea-margin" }, markdown: "Body text", backlinks: [], broken: [], frontmatter: {}, outbound: [], path: "", suggested: [] }) as never);
    render(wrap(withGraph({ getPage }), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    act(() => useKb.getState().setSelection(["idea-margin"]));
    await userEvent.click(await screen.findByRole("button", { name: "Details" }));
    await userEvent.click(await screen.findByRole("button", { name: "Read" }));
    expect(await screen.findByTestId("md")).toHaveTextContent("Body text");
    expect(screen.getByRole("link", { name: /open full page/i })).toHaveAttribute("href", "/app/pages/idea-margin");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("complementary", { name: "Page reader" })).not.toBeInTheDocument();
  });

});

describe("flag calm-graph", () => {
  const calmOn = (fn: () => Promise<void>) => fn;

  it("on: a bare first visit on the default opens on Concepts, and a saved Sources stays", calmOn(async () => {
    useGraphUi.getState().applyStory("map");
    const first = render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    await waitFor(() => expect(useGraphUi.getState().story).toBe("concepts"));
    useGraphUi.getState().applyStory("sources");
    first.unmount();
    render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
    await screen.findByTestId("graph-stats");
    expect(useGraphUi.getState().story).toBe("sources");
  }));

});

describe("the empty-space menu", () => {
  it("closes on Escape, even from the search line, and on a press outside it", async () => {
    render(wrap(withGraph(), <><input aria-label="outside" /><GraphScreen search={{}} host={host} /></>));
    await screen.findByTestId("graph-stats");
    const open = () => act(() => void screen.getByTestId("graph-canvas").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 40 })));

    open();
    expect(screen.getByRole("menu", { name: "Graph" })).toBeInTheDocument();
    screen.getByLabelText("outside").focus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu", { name: "Graph" })).not.toBeInTheDocument();

    open();
    expect(screen.getByRole("menu", { name: "Graph" })).toBeInTheDocument();
    await userEvent.pointer({ keys: "[MouseLeft]", target: screen.getByLabelText("outside") });
    expect(screen.queryByRole("menu", { name: "Graph" })).not.toBeInTheDocument();
  });
});

describe("first-run card (flag screen.first-run)", () => {
  const empty = () => wrap(withGraph({ getGraph: async () => sampleSnapshot({ nodes: [], links: [], node_count: 0 }) }), <GraphScreen search={{}} host={host} />);

  it("on: an empty kb shows the card with the drop zone, the folder form and the example link", () =>
    withFlag("screen.first-run", true, async () => {
      render(empty());
      expect(await screen.findByRole("heading", { name: "Build your knowledge base" })).toBeInTheDocument();
      expect(screen.queryByText(/no pages yet/i)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /drop files here/i })).toBeInTheDocument();
      expect(screen.getByRole("form", { name: /link a local folder/i })).toBeInTheDocument();
      // the tour's targets exist on the card
      expect(document.querySelector('[data-tour="first-run"] [aria-label="Drop files here"]')).not.toBeNull();
      await userEvent.click(screen.getByRole("link", { name: /open an example/i }));
      expect(host.go).toHaveBeenCalledWith("/", { start: "true" });
    }));

  it("on: the card is gone once the kb has a page", () =>
    withFlag("screen.first-run", true, async () => {
      render(wrap(withGraph(), <GraphScreen search={{}} host={host} />));
      expect(await screen.findByTestId("graph-stats")).toBeInTheDocument();
      expect(screen.queryByTestId("first-run")).not.toBeInTheDocument();
    }));

  it("off: the plain empty message stays", () =>
    withFlag("screen.first-run", false, async () => {
      render(empty());
      expect(await screen.findByText(/no pages yet/i)).toBeInTheDocument();
      expect(screen.queryByTestId("first-run")).not.toBeInTheDocument();
    }));
});
