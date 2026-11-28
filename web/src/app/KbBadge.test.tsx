import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useHeaderFold } from "@/app/headerFold";
import { App } from "@/app/providers";
import { createAppRouter } from "@/app/router";
import type { DataSource } from "@/api";
import type { KbInfo, KbList } from "@/api/types";
import { sampleSnapshot } from "@/features/graph/fixtures";
import { useGraphUi } from "@/features/graph/store";
import { withFlag } from "@/flags/testing";
import { mockDataSource } from "@/test/datasource";

// the menu drives the graph screen; its canvas needs a real 2D context, which jsdom has not
vi.mock("@/features/graph/GraphCanvas", async () => {
  const { forwardRef } = await import("react");
  return { GraphCanvas: forwardRef(() => <div data-testid="canvas" />) };
});

const git = { repo: true, branch: "main" } as KbList["kbs"][number]["git"];
const row = (id: string, name: string, active = false) => ({ id, name, root: `/b/${id}`, schema_version: "1.3", error: "", active, starred: false, git });
const list = (extra: ReturnType<typeof row>[] = []): KbList => ({
  bases_dir: "/b", think_root: "/t", active: "alpha",
  kbs: [row("alpha", "Alpha", true), row("beta", "Beta"), ...extra],
});
const info = { id: "alpha", name: "Alpha", root: "/b/alpha", git } as unknown as KbInfo;

function open(path: string, over: Partial<DataSource> = {}) {
  const graphs: (readonly string[] | undefined)[] = [];
  const ds: Partial<DataSource> = {
    getKb: async () => info,
    listKbs: async () => list(),
    getGraph: async (o) => (graphs.push(o?.kbs), sampleSnapshot()),
    getShareStatus: async () => ({ status: null, chip: null }),
    getGraphNodes: async () => [],
    ...over,
  };
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }), "");
  render(<App source={mockDataSource(ds)} router={router} />);
  return { router, graphs };
}

describe("header knowledge base menu (kb-view)", () => {
  // these tests read the app bar itself, so keep it open on the graph (flag header-fold folds it by default)
  beforeEach(() => {
    localStorage.clear();
    useHeaderFold.setState({ folded: false });
  });

  it("flag on: ticks show more knowledge bases, and unticking all shows none", () =>
    withFlag("kb-view", true, async () => {
      const { router } = open("/graph");
      await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
      const beta = await screen.findByRole("checkbox", { name: /Beta/ });
      await userEvent.click(beta);
      await waitFor(() => expect(router.state.location.search).toMatchObject({ kbs: "alpha,beta" }));
      await userEvent.click(screen.getByRole("checkbox", { name: /Alpha/ }));
      await userEvent.click(screen.getByRole("checkbox", { name: /Beta/ }));
      await waitFor(() => expect(router.state.location.search).toMatchObject({ kbs: "none" }));
      expect(await screen.findByText(/No knowledge base is shown/)).toBeInTheDocument();
    }));

  it("an app opened on a folder outside the bases dir still lists its own knowledge base, so every region has a row", () =>
    withFlag("kb-view", true, async () => {
      const { router } = open("/graph?kbs=beta,gamma", {
        getKb: async () => ({ ...info, id: "gamma", name: "Gamma" }) as KbInfo,
        listKbs: async () => ({ ...list(), active: "", kbs: [row("alpha", "Alpha"), row("beta", "Beta")] }),
      });
      await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
      const menu = await screen.findByRole("dialog", { name: /Knowledge bases on the graph/ });
      const boxes = within(menu).getAllByRole("checkbox");
      expect(boxes).toHaveLength(3);
      const own = within(menu).getByRole("checkbox", { name: /Gamma/ });
      expect(boxes[0]).toBe(own);
      expect(own).toBeChecked();
      expect(own.closest("label")).toHaveTextContent("this app");
      await userEvent.click(own);
      await waitFor(() => expect(router.state.location.search).toMatchObject({ kbs: "beta" }));
    }));

  it("lists the knowledge bases of the bases dir and offers no add-folder form (one discovery path)", () =>
    withFlag("kb-view", true, async () => {
      open("/graph");
      await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
      const menu = await screen.findByRole("dialog", { name: /Knowledge bases on the graph/ });
      expect(within(menu).getAllByRole("checkbox")).toHaveLength(2);
      expect(within(menu).queryByLabelText(/Add a folder/)).toBeNull();
      expect(within(menu).queryByRole("button", { name: /^Add$/ })).toBeNull();
    }));

  it("the search line filters by name or id, and Enter shows the first match alone", () =>
    withFlag("kb-view", true, async () => {
      const { router } = open("/graph", { listKbs: async () => list([row("gamma", "Gamma notes")]) });
      await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
      const menu = await screen.findByRole("dialog", { name: /Knowledge bases on the graph/ });
      await userEvent.type(within(menu).getByRole("searchbox", { name: "Search knowledge bases" }), "notes");
      expect(within(menu).getAllByRole("checkbox").map((c) => c.closest("label")?.textContent)).toEqual([expect.stringMatching(/Gamma notes/)]);
      await userEvent.keyboard("{Enter}");
      await waitFor(() => expect(router.state.location.search).toMatchObject({ kbs: "gamma" }));
    }));

  it("starred knowledge bases lead the menu, and the star calls the server", () =>
    withFlag("kb-view", true, async () => {
      const starKb = vi.fn(async (id: string, starred: boolean) => ({ ...list(), kbs: list().kbs.map((r) => (r.id === id ? { ...r, starred } : r)) }));
      open("/graph", { starKb });
      await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
      const menu = await screen.findByRole("dialog", { name: /Knowledge bases on the graph/ });
      await userEvent.click(within(menu).getByRole("button", { name: "Star Beta" }));
      expect(starKb).toHaveBeenCalledWith("beta", true);
      const group = await within(menu).findByRole("group", { name: "Starred" });
      expect(within(group).getByText("Beta")).toBeInTheDocument();
      expect(within(menu).getByRole("button", { name: "Star Beta" })).toHaveAttribute("aria-pressed", "true");
    }));

  it("rows sort by graph size, show it in small print, and a too-small one is red", () =>
    withFlag("kb-view", true, async () => {
      open("/graph", {
        getKbStats: async () => ({ kbs: { alpha: { concepts: 3, sources: 1, edges: 1 }, beta: { concepts: 40, sources: 12, edges: 60 } }, pending: [] }),
      });
      await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
      const menu = await screen.findByRole("dialog", { name: /Knowledge bases on the graph/ });
      await waitFor(() => expect(within(menu).getAllByTestId("kb-size")).toHaveLength(2));
      const labels = within(menu).getAllByRole("checkbox").map((c) => c.closest("label")?.textContent ?? "");
      expect(labels[0]).toMatch(/Beta/);
      const [big, small] = within(menu).getAllByTestId("kb-size");
      expect(big).toHaveTextContent("40c · 12s · 60e");
      expect(small).toHaveClass("text-destructive");
      expect(small?.getAttribute("title")).toMatch(/only 3 concepts/);
    }));

  it("flag off: the title is the plain link to System → Knowledge bases", () =>
    withFlag("kb-view", false, async () => {
      open("/graph?kbs=beta");
      expect(await screen.findByRole("link", { name: "Knowledge base" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Knowledge bases" })).toBeNull();
    }));
});

describe("header knowledge base menu: Show all (graph.all-kbs)", () => {
  beforeEach(() => {
    localStorage.clear();
    useHeaderFold.setState({ folded: false });
  });

  it("flag off: the menu has no Show all", () =>
    withFlag("kb-view", true, () =>
      withFlag("graph.all-kbs", false, async () => {
        open("/graph");
        await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
        await screen.findByRole("checkbox", { name: /Beta/ });
        expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
      }),
    ));

  it("flag on without typed relations: no Show all, the view would have nothing to draw", () =>
    withFlag("kb-view", true, () =>
      withFlag("graph-relations", false, () =>
        withFlag("graph.all-kbs", true, async () => {
          open("/graph");
          await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
          await screen.findByRole("checkbox", { name: /Beta/ });
          expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
        }),
      ),
    ));

  it("flag on: Show all puts every knowledge base that opens on the graph, in the view that joins them", () =>
    withFlag("kb-view", true, () =>
      withFlag("graph-relations", true, () =>
      withFlag("graph.all-kbs", true, async () => {
        const broken = { ...row("gamma", "Gamma"), error: "kb.toml is not readable" };
        const { router, graphs } = open("/graph", { listKbs: async () => list([broken]) });
        await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
        await userEvent.click(await screen.findByRole("button", { name: "Show all" }));
        await waitFor(() => expect(router.state.location.search).toMatchObject({ kbs: "alpha,beta", view: "across-kbs" }));
        await waitFor(() => expect(graphs.some((k) => k?.join(",") === "alpha,beta")).toBe(true));
        await waitFor(() => expect(useGraphUi.getState().story).toBe("across-kbs"));       // the graph applied the URL's view
      }),
      ),
    ));
});

describe("header title without an import adapter", () => {
  it("a build that is not the private share profile shows no add button", async () => {
    const ds = { ...mockDataSource({ getShareStatus: async () => ({ status: null, chip: null }) }), kind: "embedded" } as DataSource;
    render(<App source={ds} router={createAppRouter(createMemoryHistory({ initialEntries: ["/"] }), "")} />);
    await screen.findByRole("banner");
    expect(screen.queryByRole("button", { name: "Add knowledge base" })).toBeNull();
  });
});

describe("flag header-fold in the app shell", () => {
  beforeEach(() => {
    localStorage.clear();
    useHeaderFold.setState({ folded: true, mounted: false });
  });

  it("on: the bar folds on the graph once its chevron is there", () =>
    withFlag("graph-shell", true, () =>
      withFlag("header-fold", true, async () => {
        open("/graph");
        await screen.findByRole("button", { name: "Show the app bar" });
        const bar = document.querySelector("header");
        expect(bar).toHaveAttribute("data-folded");
        expect(bar).toHaveAttribute("aria-hidden", "true");
      }),
    ));

  it("on: another route keeps an active bar though the stored choice is folded", () =>
    withFlag("graph-shell", true, () =>
      withFlag("header-fold", true, async () => {
        open("/system");
        await waitFor(() => expect(document.querySelector("header")).not.toBeNull());
        const bar = document.querySelector("header");
        expect(bar).not.toHaveAttribute("data-folded");
        expect(bar).not.toHaveAttribute("inert");
      }),
    ));
});
