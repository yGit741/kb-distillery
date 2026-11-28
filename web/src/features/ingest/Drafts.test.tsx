import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { DataSourceProvider, type DataSource } from "@/api";
import type { Draft, DraftItem, DraftLink, KbList } from "@/api/types";
import { withFlag } from "@/flags/testing";
import { mockDataSource } from "@/test/datasource";
import IngestScreen from "./index";

const git = { repo: true, branch: "main" } as KbList["kbs"][number]["git"];
const kb = (id: string, name: string, active = false) => ({ id, name, root: `/b/${id}`, schema_version: "1.5", error: "", active, starred: false, git });
const link = (url: string, label: string, picked: boolean, why: string): DraftLink => ({ url, label, picked, why, item: "", error: "" });
const item = (id: string, over: Partial<DraftItem> = {}): DraftItem => ({
  id, kind: "file", name: `${id}.md`, size: 2048, added: "2026-11-28T10:00:00", url: "", title: "", links: [], from_item: "", promoted_to: [], previews: [], ...over,
});

/** A small draft space in memory, behind the data source the screen talks to. */
function setup(path = "/ingest?tab=drafts") {
  const drafts = new Map<string, Draft>();
  const summary = () => ({
    dir: "/b/.drafts",
    drafts: [...drafts.values()].map((d) => ({ id: d.id, title: d.title, created: d.created, updated: d.updated, items: d.items.length, promoted: d.promoted.map((p) => p.kb) })),
  });
  const of = (id: string) => structuredClone(drafts.get(id)!);
  const save = (d: Draft) => (drafts.set(d.id, d), structuredClone(d));
  const calls = {
    promoteDraft: vi.fn(async (id: string, target: string) => {
      const d = of(id);
      d.items.forEach((i) => (i.promoted_to = [target]));
      d.promoted.push({ kb: target, at: "now", commit: "abc1234", version: "kb-0.1.1", files: [] });
      return { draft: save(d), kb: target, files: d.items.map((i) => ({ name: i.name, status: "added", reason: null, raw_path: `raw/web-clips/${i.name}` })), commit: "abc1234", version: "kb-0.1.1" };
    }),
    previewDraft: vi.fn(async (id: string, _opts: { tier: string; backend: string }) => {
      const d = of(id);
      d.items.forEach((i, n) => (i.previews = [{ kb: "thesis", job_id: `0000000${n + 1}`, at: "now" }]));
      return { draft: save(d), kb: "thesis", jobs: d.items.map((i, n) => ({ item: i.id, name: i.name, job_id: `0000000${n + 1}` })), refused: [] };
    }),
    fetchDraftLinks: vi.fn(async (id: string, itemId: string) => {
      const d = of(id);
      const src = d.items.find((i) => i.id === itemId)!;
      for (const l of src.links ?? []) {
        if (l.picked && !l.item) {
          const page = item(`i00${d.items.length + 1}-page`, { kind: "page", name: "page.html", title: `Page of ${l.label}`, url: l.url, from_item: itemId });
          d.items.push(page);
          l.item = page.id;
        }
      }
      return save(d);
    }),
  };
  const ds = mockDataSource({
    listKbs: async () => ({ bases_dir: "/b", think_root: "/t", active: "thesis", kbs: [kb("thesis", "Thesis", true), kb("productivity", "Productivity")] }),
    listDrafts: async () => summary(),
    createDraft: async (title) => save({ id: `d-${drafts.size + 1}`, title: title || "Untitled draft", created: "c", updated: "u", items: [], promoted: [] }),
    getDraft: async (id) => of(id),
    discardDraft: async (id) => (drafts.delete(id), summary()),
    addDraftFiles: async (id, files) => {
      const d = of(id);
      files.forEach((f, n) => d.items.push(item(`i00${d.items.length + n + 1}-file`, { name: f.name, title: f.name })));
      return { draft: save(d), refused: [] };
    },
    addDraftUrl: async (id, url) => {
      const d = of(id);
      d.items.push(item("i001-video", {
        kind: "video", name: "a-design-video.md", title: "A design video", url,
        links: [link("https://styles.example.org", "Design systems", true, "listed under links or resources"),
                link("https://example.com/accelerator", "Join my accelerator", false, "reads as promotion")],
      }));
      return save(d);
    },
    removeDraftItem: async (id, itemId) => {
      const d = of(id);
      d.items = d.items.filter((i) => i.id !== itemId);
      return save(d);
    },
    setDraftLinks: async (id, itemId, picked) => {
      const d = of(id);
      d.items.find((i) => i.id === itemId)!.links!.forEach((l) => (l.picked = picked.includes(l.url)));
      return save(d);
    },
    getKb: async () => ({ id: "thesis", name: "Thesis" }) as never,
    ...calls,
  } as Partial<DataSource>);
  const root = createRootRoute();
  const route = createRoute({ getParentRoute: () => root, path: "/ingest", component: IngestScreen });
  const router = createRouter({ routeTree: root.addChildren([route]), history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <DataSourceProvider source={ds}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </DataSourceProvider>,
  );
  return { ...calls, drafts };
}

const both = <T,>(drafts: boolean, fn: () => T) => withFlag("ui.data-system-split", true, () => withFlag("drafts.capture", drafts, fn));

describe("Ingest → Drafts (flag drafts.capture)", () => {
  it("off: Ingest has no Drafts tab, and its address shows the Overview", () =>
    both(false, async () => {
      setup();
      const tabs = await screen.findByRole("tablist", { name: "Ingest sections" });
      expect(within(tabs).queryByRole("tab", { name: "Drafts" })).toBeNull();
      expect(within(tabs).getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    }));

  it("on: a new draft takes a video address, shows its links ticked or not, and fetches only the ticked ones", () =>
    both(true, async () => {
      const { fetchDraftLinks } = setup();
      const user = userEvent.setup();
      expect(await screen.findByRole("tab", { name: "Drafts" })).toHaveAttribute("aria-selected", "true");
      expect(await screen.findByText("No drafts yet.")).toBeInTheDocument();
      await user.type(screen.getByLabelText("Draft name"), "Design skill");
      await user.click(screen.getByRole("button", { name: "New" }));
      expect(await screen.findByText(/Nothing here is in a knowledge base yet/)).toBeInTheDocument();
      await user.type(screen.getByLabelText("Address"), "https://www.youtube.com/watch?v=abcdefghijk");
      await user.click(screen.getByRole("button", { name: "Capture" }));
      const video = await screen.findByRole("listitem", { name: "A design video" });
      const source = within(video).getByRole("checkbox", { name: /Design systems/ });
      const promo = within(video).getByRole("checkbox", { name: /Join my accelerator/ });
      expect(source).toBeChecked();
      expect(promo).not.toBeChecked();
      expect(within(video).getByText(/reads as promotion/)).toBeInTheDocument();
      await user.click(within(video).getByRole("button", { name: "Fetch ticked (1)" }));
      expect(fetchDraftLinks).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole("listitem", { name: "Page of Design systems" })).toBeInTheDocument();
      await waitFor(() => expect(within(video).getByRole("button", { name: "Fetch ticked (0)" })).toBeDisabled());
      expect(screen.queryByRole("listitem", { name: /accelerator/ })).toBeNull();
    }));

  it("on: a dropped file is promoted to the chosen knowledge base, and the draft says where it went", () =>
    both(true, async () => {
      const { promoteDraft } = setup();
      const user = userEvent.setup();
      await user.type(await screen.findByLabelText("Draft name"), "Articles");
      await user.click(screen.getByRole("button", { name: "New" }));
      await user.upload(await screen.findByTestId("draft-files-input"), new File(["# a"], "article-one.md", { type: "text/markdown" }));
      expect(await screen.findByRole("listitem", { name: "article-one.md" })).toBeInTheDocument();
      const go = screen.getByRole("button", { name: "Promote" });
      expect(go).toBeDisabled();                                       // no knowledge base is chosen for you
      await user.selectOptions(screen.getByLabelText("Knowledge base"), "productivity");
      await user.click(go);
      expect(promoteDraft).toHaveBeenCalledWith("d-1", "productivity");
      expect(await screen.findByText("Saved in productivity as kb-0.1.1.")).toBeInTheDocument();
      expect(await screen.findByText(/in productivity$/)).toBeInTheDocument();
    }));

  it("on: Discard asks once, then the draft is gone", () =>
    both(true, async () => {
      const { drafts } = setup();
      const user = userEvent.setup();
      await user.type(await screen.findByLabelText("Draft name"), "Scratch");
      await user.click(screen.getByRole("button", { name: "New" }));
      await user.click(await screen.findByRole("button", { name: "Discard" }));
      expect(drafts.size).toBe(1);
      await user.click(screen.getByRole("button", { name: "Delete" }));
      expect(await screen.findByText("No drafts yet.")).toBeInTheDocument();
      expect(drafts.size).toBe(0);
    }));
});

describe("Drafts: Preview in this knowledge base (flag drafts.preview)", () => {
  const draftWithOneFile = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(await screen.findByLabelText("Draft name"), "Articles");
    await user.click(screen.getByRole("button", { name: "New" }));
    await user.upload(await screen.findByTestId("draft-files-input"), new File(["# a"], "article-one.md", { type: "text/markdown" }));
    await screen.findByRole("listitem", { name: "article-one.md" });
  };

  it("off: a draft offers promote only", () =>
    both(true, () =>
      withFlag("drafts.preview", false, async () => {
        setup();
        await draftWithOneFile(userEvent.setup());
        expect(screen.getByRole("button", { name: "Promote" })).toBeInTheDocument();
        expect(screen.queryByText(/^Preview in/)).toBeNull();
      }),
    ));

  it("on: the run carries the chosen depth and billing, and points to where the proposals arrive", () =>
    both(true, () =>
      withFlag("drafts.preview", true, async () => {
        const { previewDraft } = setup();
        const user = userEvent.setup();
        await draftWithOneFile(user);
        expect(await screen.findByText("Preview in Thesis")).toBeInTheDocument();
        await user.selectOptions(screen.getByLabelText("Reading depth"), "easy");
        await user.selectOptions(screen.getByLabelText("Model billing"), "batch");
        await user.click(screen.getByRole("button", { name: "Preview 1 item" }));
        expect(previewDraft).toHaveBeenCalledWith("d-1", { tier: "easy", backend: "batch" });
        expect(await screen.findByText(/1 preview is being prepared in thesis/)).toBeInTheDocument();
        expect(await screen.findByText(/previewed in thesis$/)).toBeInTheDocument();
      }),
    ));
});

