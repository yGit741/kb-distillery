import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useHeaderFold } from "@/app/headerFold";
import { App } from "@/app/providers";
import { createAppRouter } from "@/app/router";
import type { DataSource } from "@/api";
import type { KbInfo, KbList } from "@/api/types";
import { sampleSnapshot } from "@/features/graph/fixtures";
import { withFlag } from "@/flags/testing";
import { KB_INGEST_AFTER_SWITCH, kbSwitchNav, kbSwitchTiming, StagedSources } from "@/components/kbMulti";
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

describe("header knowledge base menu: switch and create (kb.multi)", () => {
  const reload = kbSwitchNav.reload;
  const timing = { ...kbSwitchTiming };
  beforeEach(() => {
    localStorage.clear();
    useHeaderFold.setState({ folded: false });
  });
  afterEach(() => {
    kbSwitchNav.reload = reload;
    Object.assign(kbSwitchTiming, timing);
  });
  const menu = async () => userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));

  it("flag off: the menu has no Switch and no form for a new one", () =>
    withFlag("kb-view", true, () =>
      withFlag("kb.multi", false, async () => {
        open("/graph");
        await menu();
        await screen.findByRole("checkbox", { name: /Beta/ });
        expect(screen.queryByRole("button", { name: /Switch to/ })).toBeNull();
        expect(screen.queryByRole("button", { name: /New knowledge base/ })).toBeNull();
      }),
    ));

  it("flag on: Switch asks the server to restart, waits for the new knowledge base and reloads; this app's row has none", () =>
    withFlag("kb-view", true, () =>
      withFlag("kb.multi", true, async () => {
        let serving = "alpha";
        const switchKb = vi.fn(async (id: string) => ((serving = id), { previous: "alpha", to: id, name: "Beta" }));
        kbSwitchNav.reload = vi.fn();
        open("/graph", { getKb: async () => ({ ...info, id: serving }) as KbInfo, switchKb });
        await menu();
        expect(screen.queryByRole("button", { name: "Switch to Alpha" })).toBeNull();
        await userEvent.click(await screen.findByRole("button", { name: "Switch to Beta" }));
        expect(switchKb).toHaveBeenCalledWith("beta");
        expect(await screen.findByText(/Switching to Beta/)).toBeInTheDocument();
        await waitFor(() => expect(kbSwitchNav.reload).toHaveBeenCalledWith("beta"), { timeout: 4000 });
      }),
    ));

  it("flag on: a refused switch shows the server's reason and nothing reloads", () =>
    withFlag("kb-view", true, () =>
      withFlag("kb.multi", true, async () => {
        kbSwitchNav.reload = vi.fn();
        open("/graph", { switchKb: async () => Promise.reject(new Error("an edit session is open here")) });
        await menu();
        await userEvent.click(await screen.findByRole("button", { name: "Switch to Beta" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("an edit session is open here");
        expect(kbSwitchNav.reload).not.toHaveBeenCalled();
      }),
    ));

  it("flag on: a server that never restarted is named as such when the wait gives up", () =>
    withFlag("kb-view", true, () =>
      withFlag("kb.multi", true, async () => {
        Object.assign(kbSwitchTiming, { pollMs: 10, giveUpMs: 30 });
        kbSwitchNav.reload = vi.fn();
        open("/graph", { switchKb: async (id: string) => ({ previous: "alpha", to: id, name: "Beta" }) });
        await menu();
        await userEvent.click(await screen.findByRole("button", { name: "Switch to Beta" }));
        expect(await screen.findByText(/The switch did not happen: the app still serves alpha/)).toBeInTheDocument();
        expect(kbSwitchNav.reload).not.toHaveBeenCalled();
      }),
    ));

  it("flag on: the form makes a new, empty knowledge base, its id following the name", () =>
    withFlag("kb-view", true, () =>
      withFlag("kb.multi", true, async () => {
        const createKb = vi.fn(async (r: { id: string; name: string; kit: string }) => list([row(r.id, r.name)]));
        open("/graph", { createKb, listKbKits: async () => ({ kits: [{ id: "base", description: "A small general knowledge base." }, { id: "research", description: "" }] }) });
        await menu();
        await userEvent.click(await screen.findByRole("button", { name: /New knowledge base/ }));
        const form = await screen.findByRole("form", { name: "New knowledge base" });
        await userEvent.type(within(form).getByLabelText("Name"), "My Notes 2");
        expect(within(form).getByLabelText("Id (folder name)")).toHaveValue("my-notes-2");
        expect(await within(form).findByText("A small general knowledge base.")).toBeInTheDocument();
        await userEvent.click(within(form).getByRole("button", { name: "Create" }));
        expect(createKb).toHaveBeenCalledWith({ id: "my-notes-2", name: "My Notes 2", kit: "base" });
        expect(await screen.findByRole("checkbox", { name: /My Notes 2/ })).toBeInTheDocument();
        expect(screen.queryByRole("form", { name: "New knowledge base" })).toBeNull();
      }),
    ));
});

describe("a new knowledge base with its sources (kb.multi)", () => {
  const reload = kbSwitchNav.reload;
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    useHeaderFold.setState({ folded: false });
  });
  afterEach(() => {
    kbSwitchNav.reload = reload;
  });

  it("dropped files are held, the app moves onto the new knowledge base and lands on Ingest", () =>
    withFlag("kb-view", true, () =>
      withFlag("kb.multi", true, async () => {
        let serving = "alpha";
        const createKbWithSources = vi.fn(async (r: { id: string; name: string }) => ({ id: r.id, name: r.name, staged: ["a.md"], skipped: [{ name: "x.png", why: "not read" }] }));
        const switchKb = vi.fn(async (id: string) => ((serving = id), { previous: "alpha", to: id, name: "Gamma" }));
        kbSwitchNav.reload = vi.fn();
        open("/graph", { getKb: async () => ({ ...info, id: serving }) as KbInfo, createKbWithSources, switchKb, listKbKits: async () => ({ kits: [{ id: "base", description: "" }] }) });
        await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
        await userEvent.click(await screen.findByRole("button", { name: /New knowledge base/ }));
        const form = await screen.findByRole("form", { name: "New knowledge base" });
        await userEvent.type(within(form).getByLabelText("Name"), "Gamma");
        await userEvent.upload(within(form).getByTestId("kb-new-files"), [new File(["# A"], "a.md", { type: "text/markdown" })]);
        expect(within(form).getByTestId("kb-new-picked")).toHaveTextContent("1 source: a.md");
        await userEvent.click(within(form).getByRole("button", { name: "Create, open and ingest" }));
        await waitFor(() => expect(createKbWithSources).toHaveBeenCalled());
        const req = createKbWithSources.mock.calls[0]![0] as unknown as { id: string; files: File[] };
        expect(req.id).toBe("gamma");
        expect(req.files.map((f) => f.name)).toEqual(["a.md"]);
        expect(sessionStorage.getItem(KB_INGEST_AFTER_SWITCH)).toBe("gamma");
        expect(switchKb).toHaveBeenCalledWith("gamma");
        await waitFor(() => expect(kbSwitchNav.reload).toHaveBeenCalledWith("gamma", "/app/ingest"), { timeout: 4000 });
      }),
    ));

  it("a refused move leaves no promise to ingest behind", () =>
    withFlag("kb-view", true, () =>
      withFlag("kb.multi", true, async () => {
        kbSwitchNav.reload = vi.fn();
        const createKbWithSources = vi.fn(async (r: { id: string; name: string }) => ({ id: r.id, name: r.name, staged: ["a.md"], skipped: [] }));
        open("/graph", { createKbWithSources, switchKb: async () => Promise.reject(new Error("an ingest job is still running here")), listKbKits: async () => ({ kits: [{ id: "base", description: "" }] }) });
        await userEvent.click(await screen.findByRole("button", { name: "Knowledge bases" }));
        await userEvent.click(await screen.findByRole("button", { name: /New knowledge base/ }));
        const form = await screen.findByRole("form", { name: "New knowledge base" });
        await userEvent.type(within(form).getByLabelText("Name"), "Gamma");
        await userEvent.upload(within(form).getByTestId("kb-new-files"), [new File(["# A"], "a.md", { type: "text/markdown" })]);
        await userEvent.click(within(form).getByRole("button", { name: "Create, open and ingest" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("an ingest job is still running here");
        expect(sessionStorage.getItem(KB_INGEST_AFTER_SWITCH)).toBeNull();
        expect(kbSwitchNav.reload).not.toHaveBeenCalled();
      }),
    ));

  it("the Ingest line starts the held sources at once after the move, and only then", async () => {
    sessionStorage.setItem(KB_INGEST_AFTER_SWITCH, "alpha");
    const ingestStaged = vi.fn(async () => ({ kb: "alpha", jobs: [{ name: "a.md", job_id: "j1" }], failed: [{ name: "b.md", error: "too big" }] }));
    const ds = mockDataSource({ getKb: async () => info, getStagedSources: async () => ({ kb: "alpha", files: ["a.md", "b.md"] }), ingestStaged });
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { DataSourceProvider } = await import("@/api");
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DataSourceProvider source={ds}>
          <StagedSources />
        </DataSourceProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/1 source is being read/)).toBeInTheDocument();
    expect(screen.getByText(/b.md: too big/)).toBeInTheDocument();
    expect(ingestStaged).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(KB_INGEST_AFTER_SWITCH)).toBeNull();
  });

  it("without the move the Ingest line offers the held sources and waits", async () => {
    const ingestStaged = vi.fn(async () => ({ kb: "alpha", jobs: [], failed: [] }));
    const ds = mockDataSource({ getKb: async () => info, getStagedSources: async () => ({ kb: "alpha", files: ["a.md"] }), ingestStaged });
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { DataSourceProvider } = await import("@/api");
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DataSourceProvider source={ds}>
          <StagedSources />
        </DataSourceProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/1 source is held for this knowledge base/)).toBeInTheDocument();
    expect(ingestStaged).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Ingest them" }));
    expect(ingestStaged).toHaveBeenCalledTimes(1);
  });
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
