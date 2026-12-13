import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DataSourceProvider, type DataSource } from "@/api";
import { useHeaderFold } from "@/app/headerFold";
import { mockDataSource } from "@/test/datasource";
import { sampleSnapshot } from "../fixtures";
import { GraphScreen, type GraphHost } from "../GraphScreen";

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
  href: (to) => `/app${to}`,
};

const ds = (over: Partial<DataSource> = {}): DataSource =>
  mockDataSource({ getGraph: async () => sampleSnapshot(), ...over, search: async () => ({ hits: [], total: 0 }), listRecent: async () => ({ recent: [] }), listViews: async () => ({ views: [] }) });

const screenWith = (over: Partial<DataSource> = {}) =>
  render(
    <DataSourceProvider source={ds(over)}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <GraphScreen search={{}} host={host} />
      </QueryClientProvider>
    </DataSourceProvider>,
  );

beforeEach(() => {
  localStorage.clear();
  useHeaderFold.setState({ folded: true, mounted: false });
});

describe("the header fold on the graph screen", () => {

  it("on: a graph that fails to load keeps the bar, since there is no chevron to bring it back", async () => {
        screenWith({ getGraph: async () => { throw new Error("down"); } });
        expect(await screen.findByText(/could not load the graph/i)).toBeInTheDocument();
        expect(screen.getByTestId("graph-screen").className).toContain("top-12");
        expect(screen.queryByTestId("header-fold")).not.toBeInTheDocument();
        expect(useHeaderFold.getState().mounted).toBe(false);
      });

  it("graph-corners: the chevron is pinned to the window's top edge, the same folded or open", async () => {
          screenWith();
          const show = await screen.findByRole("button", { name: "Show the app bar" });
          expect(show.parentElement).toBe(document.body); // out of the frame, so it does not ride its slide
          const placed = (b: HTMLElement) => [b.className.replace(/\s+/g, " "), b.style.left];
          const folded = placed(show);
          expect(folded[0]).toContain("fixed top-0");
          await userEvent.click(show);
          const hide = screen.getByRole("button", { name: "Hide the app bar" });
          expect(placed(hide)).toEqual(folded);
          await userEvent.click(hide);
          expect(screen.getByRole("button", { name: "Show the app bar" })).toBeInTheDocument();
        });

  it("off: no chevron, the frame stays under the bar", async () => {
        screenWith();
        const frame = await screen.findByTestId("graph-screen");
        expect(frame.className).toContain("top-12");
        expect(screen.queryByTestId("header-fold")).not.toBeInTheDocument();
      });
});
