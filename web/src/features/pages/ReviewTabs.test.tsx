import { createMemoryHistory } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "@/app/providers";
import { createAppRouter } from "@/app/router";
import type { DataSource } from "@/api";
import type { PageCard, PageDetail, PageIndex } from "@/api/types";
import { resetEmbed } from "@/app/embed";
import { withFlag } from "@/flags/testing";
import { mockDataSource } from "@/test/datasource";
import { postText, withoutFrontmatter } from "./ReviewTabs";

const card: PageCard = { id: "layoff-trap", title: "The layoff trap", type: "paper", maturity: "", depth: "full", areas: [], preview: "p", words: 10 };
const index: PageIndex = { generated_at: "t", pages: [card], links: [], wanted: [], wanted_total: 0 };
const PDF = "raw/printed-docs/2026-the-layoff-trap.pdf";
const POST = "raw/web-clips/review-609-post.md";
const detail = (over: Partial<PageDetail> = {}): PageDetail => ({
  card, path: "wiki/layoff-trap.md", markdown: "# The layoff trap\n\nSummary text.\n",
  frontmatter: { type: "paper", review: "609", raw: [PDF, POST] },
  backlinks: [], outbound: [], broken: [], suggested: [], review_label: "Dana's Post", ...over,
});

function open(d: PageDetail, over: Partial<DataSource> = {}, calls: string[] = []) {
  const ds: Partial<DataSource> = {
    listPages: async () => index,
    getPage: async () => d,
    getShareStatus: async () => ({ status: null, chip: null }),
    getGraphNodes: async () => [],
    rawFileUrl: (p) => `/api/raw/${p}/file`,
    getRawTranscript: async (p) => (calls.push(`transcript ${p}`), { path: p, available: true, markdown: "Transcript with $x^2$ maths." }),
    getRawText: async (p) => (calls.push(`text ${p}`), "---\nclip: 1\n---\n<!-- Review 9 | source: clip -->\nשלום\nline two"),
    ...over,
  };
  render(<App source={mockDataSource(ds)} router={createAppRouter(createMemoryHistory({ initialEntries: ["/pages/layoff-trap"] }), "")} />);
}

describe("Tabs of a reviewed paper (ui.review-page)", () => {
  beforeEach(() => {
    localStorage.clear();
    resetEmbed();
  });

  it("shows four tabs opening on Summary, labelled with the reviewer", () =>
    withFlag("ui.review-page", true, async () => {
      open(detail());
      const tabs = await screen.findAllByRole("tab");
      expect(tabs.map((t) => t.textContent)).toEqual(["Summary", "Raw Source", "Ingested Source", "Dana's Post"]);
      expect(screen.getByRole("tab", { name: "Summary" })).toHaveAttribute("aria-selected", "true");
      expect(screen.getByText("Summary text.")).toBeVisible();
    }));

  it("labels the post tab Post when no reviewer is configured", () =>
    withFlag("ui.review-page", true, async () => {
      open(detail({ review_label: "Post" }));
      expect(await screen.findByRole("tab", { name: "Post" })).toBeInTheDocument();
    }));

  it("loads a tab only when it is first opened", () =>
    withFlag("ui.review-page", true, async () => {
      const calls: string[] = [];
      open(detail(), {}, calls);
      await screen.findAllByRole("tab");
      expect(calls).toEqual([]);
      expect(document.querySelector("iframe")).toBeNull();

      fireEvent.click(screen.getByRole("tab", { name: "Raw Source" }));
      expect(document.querySelector("iframe")).toHaveAttribute("src", `/api/raw/${PDF}/file`);
      expect(calls).toEqual([]);

      fireEvent.click(screen.getByRole("tab", { name: "Ingested Source" }));
      expect(await screen.findByText(/Transcript with/)).toBeInTheDocument();
      expect(calls).toEqual([`transcript ${PDF}`]);

      fireEvent.click(screen.getByRole("tab", { name: "Dana's Post" }));
      await waitFor(() => expect(calls).toEqual([`transcript ${PDF}`, `text ${POST}`]));
      expect(await screen.findByText(/line two/)).toBeInTheDocument();
      expect(screen.queryByText(/clip: 1/)).toBeNull();            // the clip's frontmatter is not shown
      expect(screen.queryByText(/Review 9/)).toBeNull();           // nor its header comment
      fireEvent.click(screen.getByRole("tab", { name: "Summary" }));
      expect(screen.getByText("Summary text.")).toBeVisible();
    }));

  it("says so in one sentence when the PDF has no transcript", () =>
    withFlag("ui.review-page", true, async () => {
      open(detail(), { getRawTranscript: async (p) => ({ path: p, available: false, markdown: "" }) });
      fireEvent.click(await screen.findByRole("tab", { name: "Ingested Source" }));
      expect(await screen.findByText("There is no ingested transcript of this PDF yet.")).toBeInTheDocument();
    }));

  it("leaves a page without review: unchanged", () =>
    withFlag("ui.review-page", true, async () => {
      open(detail({ frontmatter: { type: "paper", raw: [PDF] }, review_label: null }));
      expect(await screen.findByText("Summary text.")).toBeInTheDocument();
      expect(screen.queryByRole("tab")).toBeNull();
    }));

  it("leaves a reviewed page unchanged while the flag is off", () =>
    withFlag("ui.review-page", false, async () => {
      open(detail());
      expect(await screen.findByText("Summary text.")).toBeInTheDocument();
      expect(screen.queryByRole("tab")).toBeNull();
    }));
});

describe("withoutFrontmatter", () => {
  it("drops a leading frontmatter block only", () => {
    expect(withoutFrontmatter("---\na: 1\n---\nbody\n---\nrule")).toBe("body\n---\nrule");
    expect(withoutFrontmatter("no block\n")).toBe("no block\n");
  });
});

describe("postText", () => {
  it("drops the clip's header comment lines and the frontmatter", () => {
    expect(postText("---\na: 1\n---\n<!-- Review 1 | source: x -->\n\nשלום\n")).toBe("שלום\n");
    expect(postText("<!-- a\nb -->\n<!-- c -->\ntext")).toBe("text");
  });
  it("keeps comments and arrows inside the post", () => {
    expect(postText("- item <!-- src -->\n- next")).toBe("- item <!-- src -->\n- next");
    expect(postText("write <!-- for a comment, then a --> b")).toBe("write <!-- for a comment, then a --> b");
  });

  it("shows both posts of a paper that was reviewed twice", () =>
    withFlag("ui.review-page", true, async () => {
      const second = "raw/web-clips/review-700-post.md";
      const calls: string[] = [];
      open(detail({ frontmatter: { type: "paper", review: "609", raw: [PDF, POST, second] } }), {}, calls);
      fireEvent.click(await screen.findByRole("tab", { name: "Dana's Post" }));
      await waitFor(() => expect(calls).toEqual([`text ${POST}`, `text ${second}`]));
    }));
});
