import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, Globe, Trash2, Upload, Video, X } from "lucide-react";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { useDataSource } from "@/api";
import { Link } from "@tanstack/react-router";
import type { Draft, DraftItem, DraftList, DraftPreviewResult, DraftPromoteResult } from "@/api/types";
import { Empty, ErrorState, Loading } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useFlag } from "@/flags/useFlag";
import { useApiQuery } from "@/lib/useApiQuery";
import { cn } from "@/lib/utils";
import { BACKENDS, DEFAULT_TIER, INGEST_LIST_KEY, TIERS } from "./model";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const STATUS_LABEL: Record<string, string> = { added: "Added", duplicate: "Already there", refused: "Refused" };
const KIND_ICON = { file: FileText, video: Video, page: Globe } as const;

const size = (n: number) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const host = (url: string) => {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/**
 * Ingest → Drafts (flag drafts.capture): the draft space. A draft holds dropped files and captured addresses outside
 * every knowledge base; nothing is digested. From here the raw material is promoted to one knowledge base, or discarded.
 */
export function DraftsView({ selected, onSelect }: { selected?: string; onSelect: (id?: string) => void }) {
  const ds = useDataSource();
  const qc = useQueryClient();
  const list = useApiQuery(["drafts"], (d) => d.listDrafts(), { staleTime: 10_000 });
  const [title, setTitle] = useState("");
  const create = useMutation({
    mutationFn: () => ds.createDraft(title.trim()),
    onSuccess: (draft) => {
      setTitle("");
      qc.setQueryData(["draft", draft.id], draft);
      void qc.invalidateQueries({ queryKey: ["drafts"] });
      onSelect(draft.id);
    },
  });
  const rows = list.data?.drafts ?? [];
  const current = selected && rows.some((d) => d.id === selected) ? selected : undefined;

  return (
    <div className="grid gap-4 md:grid-cols-[18rem_minmax(0,1fr)]">
      <Card className="self-start">
        <CardHeader>
          <CardTitle>Drafts</CardTitle>
          <CardDescription>Files and links wait here, outside every knowledge base, until you decide where they go.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form
            aria-label="New draft"
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!create.isPending) create.mutate();
            }}
          >
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Name a new draft" aria-label="Draft name" className="h-8" />
            <Button type="submit" size="sm" disabled={create.isPending}>
              New
            </Button>
          </form>
          {create.isError && <p role="alert" className="text-sm text-bad">{message(create.error)}</p>}
          {list.isPending && <Loading label="Loading drafts" rows={2} />}
          {list.isError && <ErrorState title="The drafts could not be loaded" error={list.error} onRetry={() => void list.refetch()} />}
          {list.data && !rows.length && <Empty>No drafts yet.</Empty>}
          {rows.length > 0 && (
            <ul aria-label="Drafts" className="flex flex-col gap-0.5">
              {rows.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    aria-current={d.id === current}
                    onClick={() => onSelect(d.id)}
                    className="flex w-full flex-col rounded-md px-2 py-1.5 text-left hover:bg-accent aria-[current=true]:bg-accent"
                  >
                    <span className="truncate text-sm font-medium">{d.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {d.items} {d.items === 1 ? "item" : "items"}
                      {d.promoted.length > 0 && ` · promoted to ${[...new Set(d.promoted)].join(", ")}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {current ? (
        <DraftPanel key={current} id={current} onGone={() => onSelect(undefined)} />
      ) : (
        <Card className="self-start">
          <CardContent className="p-6">
            <Empty>{rows.length ? "Pick a draft on the left, or name a new one." : "Name a draft on the left to start: for example the video or the articles you want to keep."}</Empty>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function DraftPanel({ id, onGone }: { id: string; onGone: () => void }) {
  const ds = useDataSource();
  const qc = useQueryClient();
  const draft = useApiQuery(["draft", id], (d) => d.getDraft(id), { staleTime: 5_000 });
  const put = (d: Draft) => {
    qc.setQueryData(["draft", id], d);
    void qc.invalidateQueries({ queryKey: ["drafts"] });
  };
  const [confirming, setConfirming] = useState(false);
  const discard = useMutation({
    mutationFn: () => ds.discardDraft(id),
    onSuccess: (rows: DraftList) => {
      qc.setQueryData(["drafts"], rows);
      qc.removeQueries({ queryKey: ["draft", id] });
      onGone();
    },
  });

  if (draft.isPending) return <Loading label="Loading the draft" />;
  if (draft.isError || !draft.data) return <ErrorState title="This draft could not be loaded" error={draft.error} onRetry={() => void draft.refetch()} />;
  const d = draft.data;

  return (
    <Card className="self-start">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="min-w-0">
          <CardTitle className="truncate">{d.title}</CardTitle>
          <CardDescription>
            {d.items.length} {d.items.length === 1 ? "item" : "items"}. Nothing here is in a knowledge base yet.
          </CardDescription>
        </div>
        {confirming ? (
          <div className="flex shrink-0 items-center gap-2 text-sm">
            <span className="text-muted-foreground">Delete this draft?</span>
            <Button size="sm" variant="outline" disabled={discard.isPending} onClick={() => discard.mutate()}>
              Delete
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Keep
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="ghost" className="shrink-0 text-muted-foreground" onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden /> Discard
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {discard.isError && <p role="alert" className="text-sm text-bad">{message(discard.error)}</p>}
        <Capture id={id} onDraft={put} />
        {d.items.length === 0 ? (
          <Empty>Empty. Drop a file or paste an address above.</Empty>
        ) : (
          <ul aria-label="Items in this draft" className="flex flex-col divide-y">
            {d.items.map((it) => (
              <Item key={it.id} draft={d} item={it} onDraft={put} />
            ))}
          </ul>
        )}
        <Promote draft={d} onDraft={put} />
        <Preview draft={d} onDraft={put} />
      </CardContent>
    </Card>
  );
}

/** Drop files, or paste one address. A video address can take half a minute: its subtitles are downloaded. */
function Capture({ id, onDraft }: { id: string; onDraft: (d: Draft) => void }) {
  const ds = useDataSource();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [url, setUrl] = useState("");
  const [refused, setRefused] = useState<{ name: string; reason: string }[]>([]);
  const files = useMutation({
    mutationFn: (f: File[]) => ds.addDraftFiles(id, f),
    onSuccess: (r) => {
      setRefused(r.refused);
      onDraft(r.draft);
    },
  });
  const address = useMutation({
    mutationFn: () => ds.addDraftUrl(id, url.trim()),
    onSuccess: (d) => {
      setUrl("");
      onDraft(d);
    },
  });
  const send = (f: File[]) => f.length && !files.isPending && files.mutate(f);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    send(Array.from(e.dataTransfer.files));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (url.trim() && !address.isPending) address.mutate();
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        role="button"
        tabIndex={0}
        aria-label="Drop files into this draft"
        onClick={() => input.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            input.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cn(
          "flex cursor-pointer items-center gap-3 rounded-lg border border-dashed bg-background px-4 py-3 text-left transition-colors hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
          over && "border-primary bg-accent-soft",
        )}
      >
        <span className="text-muted-foreground [&_svg]:size-5">
          <Upload aria-hidden />
        </span>
        <span className="flex flex-col">
          <span className="text-sm font-medium">{files.isPending ? "Adding…" : "Drop files here"}</span>
          <span className="text-xs text-muted-foreground">Or click to pick files. They are kept as they are.</span>
        </span>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          data-testid="draft-files-input"
          onChange={(e) => {
            send(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>
      <form aria-label="Capture an address" className="flex gap-2" onSubmit={submit}>
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste a video or page address" aria-label="Address" />
        <Button type="submit" variant="secondary" disabled={!url.trim() || address.isPending}>
          {address.isPending ? "Capturing…" : "Capture"}
        </Button>
      </form>
      {address.isPending && <p className="text-xs text-muted-foreground">Reading the address. A video can take half a minute.</p>}
      {files.isError && <p role="alert" className="text-sm text-bad">{message(files.error)}</p>}
      {address.isError && <p role="alert" className="text-sm text-bad">{message(address.error)}</p>}
      {refused.map((r) => (
        <p key={r.name} className="text-sm text-bad">
          {r.name}: {r.reason}
        </p>
      ))}
    </div>
  );
}

function Item({ draft, item, onDraft }: { draft: Draft; item: DraftItem; onDraft: (d: Draft) => void }) {
  const ds = useDataSource();
  const Icon = KIND_ICON[item.kind as keyof typeof KIND_ICON] ?? FileText;
  const remove = useMutation({ mutationFn: () => ds.removeDraftItem(draft.id, item.id), onSuccess: onDraft });
  const tick = useMutation({ mutationFn: (picked: string[]) => ds.setDraftLinks(draft.id, item.id, picked), onSuccess: onDraft });
  const fetch = useMutation({ mutationFn: () => ds.fetchDraftLinks(draft.id, item.id), onSuccess: onDraft });
  const links = item.links ?? [];
  const picked = links.filter((l) => l.picked).map((l) => l.url);
  const waiting = links.filter((l) => l.picked && !l.item).length;
  const parent = item.from_item ? draft.items.find((i) => i.id === item.from_item) : undefined;
  const toggle = (url: string) => tick.mutate(picked.includes(url) ? picked.filter((u) => u !== url) : [...picked, url]);

  return (
    <li className="flex flex-col gap-2 py-3" aria-label={item.title || item.name}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">
          <Icon aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{item.title || item.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {item.name} · {size(item.size)}
            {item.url && ` · ${host(item.url)}`}
            {parent && ` · from a link of ${parent.title || parent.name}`}
            {(item.promoted_to ?? []).length > 0 && ` · in ${(item.promoted_to ?? []).join(", ")}`}
            {(item.previews ?? []).length > 0 && ` · previewed in ${[...new Set((item.previews ?? []).map((p) => p.kb))].join(", ")}`}
          </p>
        </div>
        <button
          type="button"
          aria-label={`Remove ${item.title || item.name}`}
          title="Remove from the draft"
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      {links.length > 0 && (
        <fieldset className="ml-7 flex flex-col gap-1 rounded-md border p-2" disabled={tick.isPending || fetch.isPending}>
          <legend className="px-1 text-xs text-muted-foreground">
            Links in the description: {picked.length} of {links.length} ticked
          </legend>
          {links.map((l) => (
            <label key={l.url} className="flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 text-sm hover:bg-accent">
              <input type="checkbox" className="mt-1" checked={l.picked} onChange={() => toggle(l.url)} aria-label={`${l.label} (${host(l.url)})`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{l.label}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {host(l.url)} · {l.item ? "in the draft" : l.why}
                </span>
                {l.error && <span className="block text-xs text-bad">{l.error}</span>}
              </span>
            </label>
          ))}
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-xs text-muted-foreground">Only ticked links are fetched, and only this one level.</span>
            <Button size="sm" variant="secondary" disabled={!waiting || fetch.isPending} onClick={() => fetch.mutate()}>
              {fetch.isPending ? "Fetching…" : `Fetch ticked (${waiting})`}
            </Button>
          </div>
          {(tick.isError || fetch.isError) && <p role="alert" className="text-sm text-bad">{message(tick.error ?? fetch.error)}</p>}
        </fieldset>
      )}
      {remove.isError && <p role="alert" className="ml-7 text-sm text-bad">{message(remove.error)}</p>}
    </li>
  );
}

/** Hand the raw files to one knowledge base. The draft stays, and remembers where it went. */
function Promote({ draft, onDraft }: { draft: Draft; onDraft: (d: Draft) => void }) {
  const ds = useDataSource();
  const qc = useQueryClient();
  const kbs = useApiQuery(["kb-list"], (d) => d.listKbs(), { staleTime: 30_000 });
  const targets = (kbs.data?.kbs ?? []).filter((k) => !k.error);
  const [kb, setKb] = useState("");
  const target = kb || "";
  const [result, setResult] = useState<DraftPromoteResult>();
  const promote = useMutation({
    mutationFn: () => ds.promoteDraft(draft.id, target),
    onSuccess: (r) => {
      setResult(r);
      onDraft(r.draft);
      void qc.invalidateQueries({ queryKey: ["pipeline"] });
      void qc.invalidateQueries({ queryKey: ["graph"] });
    },
  });

  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <p className="text-sm font-medium">Promote the raw material</p>
      <p className="text-xs text-muted-foreground">
        The files go to the inbox of one knowledge base, as one step there. No other knowledge base sees them, and nothing is digested.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Knowledge base"
          value={target}
          onChange={(e) => {
            setKb(e.target.value);
            setResult(undefined);
          }}
          className="h-9 min-w-48 rounded-md border bg-transparent px-2 text-sm"
        >
          <option value="">Choose a knowledge base</option>
          {targets.map((k) => (
            <option key={k.id} value={k.id}>
              {k.name || k.id}
              {k.active ? " (this app)" : ""}
            </option>
          ))}
        </select>
        <Button disabled={!target || !draft.items.length || promote.isPending} onClick={() => promote.mutate()}>
          {promote.isPending ? "Promoting…" : "Promote"}
        </Button>
      </div>
      {promote.isError && <p role="alert" className="text-sm text-bad">{message(promote.error)}</p>}
      {result && (
        <ul aria-label="Promote results" className="flex flex-col gap-0.5 text-sm">
          {result.files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex flex-wrap gap-x-2">
              <span className="min-w-0 break-all">{f.name}</span>
              <span className={cn("text-xs", f.status === "refused" ? "text-bad" : "text-muted-foreground")}>
                {STATUS_LABEL[f.status] ?? f.status}
                {f.reason ? `: ${f.reason}` : ""}
              </span>
            </li>
          ))}
          <li className="text-xs text-muted-foreground">
            {result.commit ? `Saved in ${result.kb}${result.version ? ` as ${result.version}` : ""}.` : `Nothing new for ${result.kb}.`}
          </li>
        </ul>
      )}
    </div>
  );
}

/**
 * Flag drafts.preview: what would these items change? Each one becomes an ingest job in the knowledge base this app
 * serves and comes back as a proposal; no page changes until that proposal is applied. The digest is a model call,
 * so the backend that pays for it is picked here, per run.
 */
function Preview({ draft, onDraft }: { draft: Draft; onDraft: (d: Draft) => void }) {
  const ds = useDataSource();
  const qc = useQueryClient();
  const on = useFlag("drafts.preview");
  const kb = useApiQuery(["kb"], (d) => d.getKb(), { staleTime: Infinity, retry: false, enabled: on });
  const [tier, setTier] = useState<string>(DEFAULT_TIER);
  const [backend, setBackend] = useState("");
  const [result, setResult] = useState<DraftPreviewResult>();
  const run = useMutation({
    mutationFn: () => ds.previewDraft(draft.id, { tier, backend }),
    onSuccess: (r) => {
      setResult(r);
      onDraft(r.draft);
      void qc.invalidateQueries({ queryKey: INGEST_LIST_KEY });
    },
  });
  if (!on) return null;
  const name = kb.data?.name ?? "this knowledge base";
  const hint = TIERS.find((t) => t.id === tier)?.hint;

  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <p className="text-sm font-medium">Preview in {name}</p>
      <p className="text-xs text-muted-foreground">
        Each item is read and comes back as a proposal: the pages it would add or change. No page changes until you apply a proposal. The source
        file itself is filed in {name} when the preview starts. To preview in another knowledge base, switch to it first.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col text-xs text-muted-foreground">
          Reading depth
          <select aria-label="Reading depth" value={tier} onChange={(e) => setTier(e.target.value)} className="mt-0.5 h-9 rounded-md border bg-transparent px-2 text-sm text-foreground">
            {TIERS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-xs text-muted-foreground">
          Model billing
          <select aria-label="Model billing" value={backend} onChange={(e) => setBackend(e.target.value)} className="mt-0.5 h-9 rounded-md border bg-transparent px-2 text-sm text-foreground">
            {BACKENDS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        <Button variant="secondary" disabled={!draft.items.length || run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? "Starting…" : `Preview ${draft.items.length} ${draft.items.length === 1 ? "item" : "items"}`}
        </Button>
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {run.isError && <p role="alert" className="text-sm text-bad">{message(run.error)}</p>}
      {result && (
        <div aria-label="Preview results" className="flex flex-col gap-0.5 text-sm">
          <p>
            {result.jobs.length} {result.jobs.length === 1 ? "preview is" : "previews are"} being prepared in {result.kb}.{" "}
            <Link to={"/ingest" as "/"} className="text-primary hover:underline">
              Follow them in Ingest
            </Link>
            ; each one ends as a proposal to review.
          </p>
          {result.refused.map((r) => (
            <p key={r.name} className="text-xs text-bad">
              {r.name}: {r.reason}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
