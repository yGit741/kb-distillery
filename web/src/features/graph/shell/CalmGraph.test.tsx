import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DataSourceProvider } from "@/api";
import { mockDataSource } from "@/test/datasource";
import { sampleNodes } from "../fixtures";
import { storyById, storyTypes } from "../lab/views";
import { useGraphUi } from "../store";
import { GraphShell } from "./GraphShell";
import { activeCard, viewCards } from "./corners/panelModel";
import { applySpec } from "./corners/viewSpec";
import { useShellStore } from "./shellStore";

const byId = new Map(sampleNodes.map((n) => [n.id, n] as const));
const SHOWN = new Set(sampleNodes.map((n) => n.type));

function mount(onView = vi.fn()) {
  const ds = mockDataSource({ search: async () => ({ hits: [], total: 0 }), listRecent: async () => ({ recent: [] }), listViews: async () => ({ views: [] }) });
  render(
    <DataSourceProvider source={ds}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <GraphShell
          nodes={sampleNodes}
          byId={byId}
          colorBy="type"
          shownTypes={SHOWN}
          onFocus={vi.fn()}
          onRead={vi.fn()}
          onShowExact={vi.fn()}
         
          onFit={vi.fn()}
          onZoom={vi.fn()}
          onReheat={vi.fn()}
          onRefresh={vi.fn()}
          views={viewCards(sampleNodes)}
          onPickView={onView}
        />
      </QueryClientProvider>
    </DataSourceProvider>,
  );
  return onView;
}

beforeEach(() => {
  useShellStore.setState({ pendingShape: null, pendingView: null, notice: null, shaping: false, shape: null, undo: null, shapeError: null });
  useGraphUi.setState({ story: "map", flyout: null });
});

const box = () => screen.getByRole("combobox", { name: /search the graph/i });

describe("flag calm-graph on", () => {
  it("the search dropdown has no Concepts, Thesis, Gaps or Sources tabs", async () => {
      mount();
      await userEvent.click(box());
      expect(screen.queryByTestId("view-switcher")).not.toBeInTheDocument();
      expect(screen.queryByTestId("view-panel")).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Switch view" })).not.toBeInTheDocument();
      for (const name of ["Concepts", "Thesis", "Gaps", "Sources"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    });

  it("picking a view goes through its slash command", async () => {
      const onView = mount();
      await userEvent.click(box());
      await userEvent.keyboard("/view: sou");
      await userEvent.click(screen.getByRole("option", { name: /View: Sources/ }));
      expect(onView).toHaveBeenCalledWith(expect.objectContaining({ id: "sources", spec: { v: 1, story: "sources" } }));
    });

  it("names the two layers by schema, never by type name, so any kit gets them", () => {
      const job = { types: [{ id: "role", layer: "concept" as const }, { id: "posting", layer: "source" as const }] };
      expect([...storyTypes(storyById("concepts"), job)!]).toEqual(["role"]);
      expect([...storyTypes(storyById("sources"), job)!].sort()).toEqual(["posting", "role"]);
      for (const id of ["concepts", "sources"]) expect(storyById(id)?.types).toBeUndefined();
      expect(storyById("concepts")?.lab).toMatchObject({ strategy: "count", count: 12 });
    });

  it("a card applies its named view and hides sources until Sources", () => {
      const applyView = vi.fn();
      const today = new Date().toISOString();
      const cards = viewCards(sampleNodes.map((n, i) => (i === 0 ? { ...n, added: today } : n)));
      applySpec(cards.find((c) => c.id === "concepts")!.spec, { applyView, showPicked: vi.fn() });
      expect(applyView).toHaveBeenCalledWith("concepts");
      expect(activeCard(cards, { story: "concepts", quick: { recent: 0 } })).toBe("concepts");
      expect(activeCard(cards, { story: "", quick: { recent: 7 } })).toBe("recent");
    });
});
