import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/providers";
import { createAppRouter } from "@/app/router";
import type { DataSource, LifecycleSnapshot } from "@/api";
import { withFlag } from "@/flags/testing";
import { mockDataSource } from "@/test/datasource";

vi.mock("force-graph", () => {
  const make = () => {
    const proxy: unknown = new Proxy({}, { get: (_t, name: string) => (name === "_destructor" ? () => {} : () => proxy) });
    return proxy;
  };
  return { default: () => () => make() };
});

const snap = { version: "0.13.1", snapshots: [], working: undefined, infra_branches: undefined } as unknown as LifecycleSnapshot;
const emptyGraph = { nodes: [], links: [], concept_links: [], facets: { types: [], maturities: [], areas: [] } } as never;

function open(path: string, over: Partial<DataSource> = {}) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }), "");
  render(
    <App
      source={mockDataSource({
        getLifecycle: async () => snap,
        getShareStatus: async () => ({ status: null, chip: null }),
        getGraphNodes: async () => [],
        getGraph: async () => emptyGraph,
        ...over,
      })}
      router={router}
    />,
  );
  return router;
}

const card = () => screen.queryByTestId("start-card");

describe("Start here guide on Home: only on request", () => {
  afterEach(() => vi.restoreAllMocks());

  it("screen.start on: Home opens on the map, never on the guide", async () => {
    await withFlag("screen.start", true, async () => {
      open("/");
      await screen.findByText(/nothing to show yet/i);
      expect(card()).toBeNull();
      expect(screen.queryByText("Start here")).toBeNull();
    });
  });

  it("/start redirects to /?start=true, which opens the guide; Close drops the param", async () => {
    await withFlag("screen.start", true, async () => {
      const router = open("/start");
      expect(await screen.findByRole("heading", { name: "Start here", level: 2 })).toBeInTheDocument();
      expect(await screen.findByText("Edit knowledge")).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/");
      expect(router.state.location.search).toEqual({ start: true });
      expect(router.state.location.href).toMatch(/\?start=true$/); // a quoted "1" would read ?start=%221%22
      await userEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(card()).toBeNull());
      expect(router.state.location.search).toEqual({});
    });
  });

  it("/?start=1 opens the guide as a flat section, not a card", async () => {
    await withFlag("screen.start", true, async () => {
      open("/?start=1");
      const el = await screen.findByTestId("start-card");
      expect(el.tagName).toBe("SECTION");
      expect(el.className).not.toMatch(/\b(mx-auto|max-w-)/);
    });
  });

  it("screen.start off: no guide, and /start lands on Home without one (the route is dropped from builds with the flag off)", async () => {
    await withFlag("screen.start", false, async () => {
      open("/start");
      await screen.findByText(/nothing to show yet/i);
      expect(card()).toBeNull();
    });
  });

  it("screen.start off: ?start=1 opens no guide either", async () => {
    await withFlag("screen.start", false, async () => {
      open("/?start=1");
      await screen.findByText(/nothing to show yet/i);
      expect(card()).toBeNull();
    });
  });
});
