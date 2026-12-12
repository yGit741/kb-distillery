import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./providers";
import { resetEmbed } from "./embed";
import { createAppRouter } from "./router";
import type { DataSource } from "@/api";
import { withFlag } from "@/flags/testing";
import { mockDataSource } from "@/test/datasource";
import { ROUTES } from "@/routes/registry";

const ds: DataSource = mockDataSource({
  getLifecycle: () => new Promise(() => {}),
  getOps: () => new Promise(() => {}),
  getHealth: () => new Promise(() => {}),
  getShareStatus: async () => ({ status: null, chip: null }),
  getGraphNodes: async () => [],
});

describe("AppShell", () => {
  it("has one nav of six tabs, one theme toggle, and a palette that reaches every screen", () => withFlag("graph-intent", false, () => withFlag("views-panel", false, () => withFlag("ui.ingest", false, () => withFlag("ui.review-deck", false, async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/app/system"] }));
    render(<App source={ds} router={router} />);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Home", "Graph", "System", "Chat", "Think", "What is it?"]);
    expect(ROUTES.length).toBeGreaterThan(3); // the rest stay routable
    expect(nav).toHaveClass("overflow-x-auto", "min-w-0"); // scrolls inside itself on phones
    expect(screen.getAllByRole("button", { name: /switch to/i })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Tours" })).toBeInTheDocument(); // left of the palette chip, on every screen
    expect(await screen.findByRole("tablist", { name: "System sections" })).toBeInTheDocument();

    await userEvent.keyboard("{Control>}k{/Control}");
    const box = await screen.findByPlaceholderText(/^Go to…/);
    await userEvent.type(box, "pages");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/pages"));
  })))));

  it("flag graph-corners drops the share chip from the bar; off, it shows", async () => {
    const shared = mockDataSource({ ...ds, getShareStatus: async () => ({ status: null, chip: { label: "kb-1.5.0 · 3 h ago", cls: "ok", title: "", href: "" } }) } as Partial<DataSource>);
    for (const on of [false, true]) {
      await withFlag("graph-corners", on, async () => {
        const router = createAppRouter(createMemoryHistory({ initialEntries: ["/app/system"] }));
        const { unmount } = render(<App source={shared} router={router} />);
        await screen.findByRole("navigation", { name: "Main" });
        if (on) {
          await new Promise((r) => setTimeout(r, 50));
          expect(screen.queryByTestId("share-chip")).toBeNull();
        } else expect(await screen.findByTestId("share-chip")).toBeInTheDocument();
        unmount();
      });
    }
  });

  it("flag ui.ingest adds an Ingest tab after What is it?, and only then", () => withFlag("graph-intent", false, () => withFlag("views-panel", false, () => withFlag("ui.ingest", true, () => withFlag("ui.review-deck", false, async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/app/system"] }));
    render(<App source={ds} router={router} />);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Home", "Graph", "System", "Chat", "Think", "What is it?", "Ingest"]);
  })))));

  it("flag ui.review-deck adds a Review tab, and only then", async () => {
    for (const on of [true, false]) {
      await withFlag("graph-intent", false, () => withFlag("views-panel", false, () => withFlag("ui.ingest", false, () => withFlag("ui.review-deck", on, async () => {
        const router = createAppRouter(createMemoryHistory({ initialEntries: ["/app/system"] }));
        const { unmount } = render(<App source={ds} router={router} />);
        const nav = await screen.findByRole("navigation", { name: "Main" });
        const tabs = [...nav.querySelectorAll("a")].map((a) => a.textContent);
        expect(tabs.includes("Review")).toBe(on);
        unmount();
      }))));
    }
  });

  it("flag views-panel: on the graph the theme toggle moves to the pinned panel; other screens keep it", async () => {
    for (const on of [true, false]) {
      await withFlag("views-panel", on, () =>
        withFlag("graph-shell", true, async () => {
          for (const [path, hidden] of [["/app/system", false], ["/app/graph", on]] as const) {
            const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
            const { unmount } = render(<App source={ds} router={router} />);
            await screen.findByRole("navigation", { name: "Main", hidden: true });
            // the graph may fold its bar away (flag header-fold), so look past aria-hidden
            expect(screen.queryAllByRole("button", { name: /switch to/i, hidden: true })).toHaveLength(hidden ? 0 : 1);
            unmount();
          }
        }),
      );
    }
  });

  it("flag graph-corners: exactly one theme switch on every screen, the bar's own, right of Tours", async () => {
    await withFlag("graph-corners", true, () =>
      withFlag("views-panel", false, () =>
      withFlag("graph-shell", true, async () => {
        for (const path of ["/app/system", "/app/graph"]) {
          const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
          const { unmount } = render(<App source={ds} router={router} />);
          await screen.findByRole("navigation", { name: "Main", hidden: true });
          // the graph here has no data, so its corners may not mount: whichever place has it, there is one switch
          await waitFor(() => expect(screen.queryAllByRole("button", { name: /switch to/i, hidden: true })).toHaveLength(1));
          unmount();
        }
        // the graph has no theme corner: on the graph the switch is the bar's own, right of Tours
        const router = createAppRouter(createMemoryHistory({ initialEntries: ["/app/graph"] }));
        const { unmount } = render(<App source={ds} router={router} />);
        await screen.findByRole("navigation", { name: "Main", hidden: true });
        const bar = document.querySelector("header")!;
        expect(bar.querySelectorAll("button[aria-label^='Switch to']")).toHaveLength(1);
        expect(document.querySelector("[data-corners=theme]")).toBeNull();
        const buttons = [...bar.querySelectorAll("button")];
        const tours = buttons.findIndex((x) => x.textContent?.includes("Tours"));
        if (tours >= 0) expect(buttons.findIndex((x) => x.getAttribute("aria-label")?.startsWith("Switch to"))).toBeGreaterThan(tours);
        unmount();
      })),
    );
  });

  it("sends the folded Pipeline and Lifecycle screens to their System tabs, search kept", async () => {
    for (const [from, tab] of [["/app/pipeline?q=raw%2Fa.pdf", "pipeline"], ["/app/lifecycle", "history"]] as const) {
      const router = createAppRouter(createMemoryHistory({ initialEntries: [from] }));
      const { unmount } = render(<App source={ds} router={router} />);
      await waitFor(() => expect(router.state.location.pathname).toBe("/system"));
      expect(router.state.location.search).toMatchObject(from.includes("q=") ? { tab, q: "raw/a.pdf" } : { tab });
      unmount();
    }
  });

  it("sends the folded Relations, Scopes and Start screens to the graph tool or the Home card", async () => {
    for (const [from, to, search] of [
      ["/app/relations?min=90", "/graph", { tool: "relations", min: "90" }],
      ["/app/scopes", "/graph", { tool: "scopes" }],
      ["/app/start", "/", { start: true }],
    ] as const) {
      const router = createAppRouter(createMemoryHistory({ initialEntries: [from] }));
      const { unmount } = render(<App source={ds} router={router} />);
      await waitFor(() => expect(router.state.location.pathname).toBe(to));
      expect(router.state.location.search).toMatchObject(search);
      unmount();
    }
  });

  it("hides the header and nav with ?embed=1", async () => {
    resetEmbed();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/app/pages?embed=1"] }));
    render(<App source={ds} router={router} />);
    await screen.findByRole("main");
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    resetEmbed();
  });
});

describe("AppShell, flag ui.data-system-split", () => {
  beforeEach(() => resetEmbed()); // an earlier ?embed=1 test leaves embed mode on
  it("on: the bar is Home, Knowledge, Ingest, System; Knowledge has its own tab row on its screens", () => withFlag("ui.data-system-split", true, () => withFlag("ui.ingest", true, async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/app/system"] }));
    render(<App source={ds} router={router} />);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Home", "Knowledge", "Ingest", "System"]);
    expect(screen.queryByRole("tablist", { name: "Knowledge sections" })).toBeNull(); // only under Knowledge
    await router.navigate({ to: "/think" as "/" });
    const tabs = await screen.findByRole("tablist", { name: "Knowledge sections" });
    expect([...tabs.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Graph", "Pages", "Think"]);
  })));

  it("on: the places are an icon rail on the left, each icon named by a tooltip; the bar keeps no nav (design contract N1 N9)", () => withFlag("ui.data-system-split", true, () => withFlag("ui.ingest", true, async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/app/system"] }));
    render(<App source={ds} router={router} />);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const rail = nav.closest("aside");
    expect(rail).not.toBeNull();
    expect(document.querySelector("header nav")).toBeNull();
    expect(nav.querySelectorAll("a svg")).toHaveLength(4); // icons, no words on screen
    expect([...rail!.querySelectorAll("[role=tooltip]")].map((t) => t.textContent)).toEqual(["Home", "Knowledge", "Ingest", "System"]);
    await waitFor(() => expect(screen.getByRole("link", { name: "System" })).toHaveClass("active"));
  })));

  it("off: no Knowledge item and no Knowledge tab row", () => withFlag("ui.data-system-split", false, async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/app/think"] }));
    render(<App source={ds} router={router} />);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent)).not.toContain("Knowledge");
    expect(screen.queryByRole("tablist", { name: "Knowledge sections" })).toBeNull();
  }));
});
