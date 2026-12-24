import { useState, type ReactNode } from "react";
import type { PageDetail } from "@/api/types";
import { useDataSource } from "@/api";
import { Markdown } from "@/components/Markdown";
import { ErrorState, Loading } from "@/components/states";
import { useApiQuery } from "@/lib/useApiQuery";
import { fmList } from "./lib";

type Tab = "summary" | "raw" | "ingested" | "post";

/** The raw files of a reviewed paper: the first PDF, and the text files (the reviewer's clipped posts, two when they reviewed it twice). */
export function reviewRaws(fm: Record<string, unknown>): { pdf: string | null; posts: string[] } {
  const raws = fmList(fm, "raw");
  return {
    pdf: raws.find((r) => r.toLowerCase().endsWith(".pdf")) ?? null,
    posts: raws.filter((r) => /\.(md|txt)$/i.test(r)),
  };
}

/** A page is a reviewed paper when its frontmatter has a `review:` value. */
export const isReviewed = (fm: Record<string, unknown>): boolean => fm["review"] !== undefined && fm["review"] !== null && fm["review"] !== "";

/** A clipped post starts with a frontmatter block; the reader sees the text only. */
export const withoutFrontmatter = (text: string): string => text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/, "");

/** The clip's own header notes (`<!-- … -->` lines before the text, such as its source line) are for tools, not
 * the reader. Only whole comment lines at the top go: a `<!--` further down may be part of the post itself. */
export const postText = (text: string): string =>
  withoutFrontmatter(text).replace(/^(?:[ \t]*\r?\n|[ \t]*<!--[\s\S]*?-->[ \t]*(?:\r?\n|$))+/, "");

const Note = ({ children }: { children: ReactNode }) => <p className="py-4 text-sm text-muted-foreground">{children}</p>;

function RawSource({ pdf }: { pdf: string | null }) {
  const ds = useDataSource();
  const url = pdf ? ds.rawFileUrl(pdf) : null;
  if (!url) return <Note>This paper has no PDF to show.</Note>;
  return <iframe src={url} title="Raw source PDF" className="h-[75vh] w-full rounded-lg border bg-card" />;
}

function IngestedSource({ pdf }: { pdf: string | null }) {
  const q = useApiQuery(["raw-transcript", pdf], (ds) => ds.getRawTranscript(pdf!), { enabled: !!pdf });
  if (!pdf) return <Note>This paper has no PDF, so there is no transcript.</Note>;
  if (q.isPending) return <Loading label="Loading transcript" rows={4} />;
  if (q.isError) return <ErrorState title="Could not load the transcript" error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data.available) return <Note>There is no ingested transcript of this PDF yet.</Note>;
  return <Markdown>{q.data.markdown}</Markdown>;
}

function Post({ post }: { post: string }) {
  const q = useApiQuery(["raw-text", post], (ds) => ds.getRawText(post));
  if (q.isPending) return <Loading label="Loading post" rows={4} />;
  if (q.isError) return <ErrorState title="Could not load the post" error={q.error} onRetry={() => void q.refetch()} />;
  return <Markdown breaks>{postText(q.data)}</Markdown>;
}

/** Tabs above the body of a reviewed paper: Summary (the page body), the PDF, its transcript and the reviewer's post.
 * A tab's content is fetched the first time it opens and then kept. */
export function ReviewTabs({ detail, summary }: { detail: PageDetail; summary: ReactNode }) {
  const { pdf, posts } = reviewRaws(detail.frontmatter);
  const [tab, setTab] = useState<Tab>("summary");
  const [seen, setSeen] = useState<ReadonlySet<Tab>>(new Set<Tab>(["summary"]));
  const open = (t: Tab) => {
    setTab(t);
    setSeen((s) => (s.has(t) ? s : new Set(s).add(t)));
  };
  const tabs: { id: Tab; label: string }[] = [
    { id: "summary", label: "Summary" },
    { id: "raw", label: "Raw Source" },
    { id: "ingested", label: "Ingested Source" },
    { id: "post", label: detail.review_label || "Post" },
  ];
  const body: Record<Tab, ReactNode> = {
    summary,
    raw: seen.has("raw") && <RawSource pdf={pdf} />,
    ingested: seen.has("ingested") && <IngestedSource pdf={pdf} />,
    post:
      seen.has("post") &&
      (posts.length ? (
        <div className="flex flex-col gap-6 divide-y [&>*+*]:pt-6">
          {posts.map((p) => (
            <div key={p}>
              <Post post={p} />
            </div>
          ))}
        </div>
      ) : (
        <Note>This paper has no review post.</Note>
      )),
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex gap-1 border-b" role="tablist" aria-label="Reviewed paper">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`review-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`review-panel-${t.id}`}
            onClick={() => open(t.id)}
            className="-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground aria-selected:border-primary aria-selected:text-foreground"
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" id={`review-panel-${t.id}`} aria-labelledby={`review-tab-${t.id}`} hidden={tab !== t.id} className="flex min-w-0 flex-col gap-4">
          {body[t.id]}
        </div>
      ))}
    </div>
  );
}
