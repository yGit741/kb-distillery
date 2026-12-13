import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FolderOpen, Upload } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { useDataSource } from "@/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type * as T from "@/api/types";
import { useApiQuery } from "@/lib/useApiQuery";

/** Flag kb.multi: what the header menu needs to move the app to another knowledge base and to make a new one. */

/** How often the page asks which knowledge base the app serves, and for how long; an object so a test can shorten it. */
export const kbSwitchTiming = { pollMs: 700, giveUpMs: 60_000 };

/** "My Notes 2" -> "my-notes-2": the id rule of `distill init` (lowercase letters, digits and dashes). */
export const kbIdFrom = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** How the page loads again after a switch; an object so a test can replace it (jsdom cannot navigate). */
export const kbSwitchNav = { reload: (_to: string, path = "/app/start") => window.location.assign(path) };

export type KbSwitchState = { to: string; name: string } | null;

/**
 * Switching restarts the server on the other knowledge base. `start(id)` asks for it, then asks which knowledge
 * base the app serves until the answer is the new one and loads the app again (`kbSwitchNav.reload`).
 * While the server is down the questions fail; that is expected and they go on for a minute before giving up.
 */
export function useKbSwitch() {
  const ds = useDataSource();
  const [switching, setSwitching] = useState<KbSwitchState>(null);
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gone = useRef(false); // the menu left the page: an answer still on its way must not ask again
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const wait = (to: string, since: number, next?: string) => {
    timer.current = setTimeout(async () => {
      let id: string | null = null;
      try {
        id = (await ds.getKb()).id ?? null;
      } catch {
        id = null; // the old server is gone and the new one is not up yet
      }
      if (gone.current) return;
      if (id === to) return next ? kbSwitchNav.reload(to, next) : kbSwitchNav.reload(to);
      if (Date.now() - since > kbSwitchTiming.giveUpMs) {
        setSwitching(null);
        setError(
          id
            ? `The switch did not happen: the app still serves ${id}. Its log says why; or start it with: distill launch --kb ${to}`
            : `The app did not come back. Start it again with: distill launch --kb ${to}`,
        );
        return;
      }
      wait(to, since, next);
    }, kbSwitchTiming.pollMs);
  };

  /** `next`: the page to load once the app serves `id` (the Start page when absent); `accepted` runs once the server
   * has agreed to restart (a refused switch leaves no trace). */
  const start = async (id: string, next?: string, accepted?: () => void) => {
    if (switching) return;
    setError("");
    try {
      const out = await ds.switchKb(id);
      accepted?.();
      setSwitching({ to: out.to, name: out.name });
      wait(out.to, Date.now(), next);
    } catch (e) {
      setError(message(e));
    }
  };
  return { switching, error, start };
}

/** What the ingest reads (`ingest_ui.UPLOAD_EXTS`). */
export const KB_SOURCE_EXTS = [".pdf", ".md", ".markdown", ".txt", ".html", ".htm"] as const;
const readable = (name: string) => KB_SOURCE_EXTS.some((e) => name.toLowerCase().endsWith(e));
export const MAX_KB_SOURCES = 100;

/**
 * A picked folder's files: only its raw/ when it has one (a repo of sources), hidden entries never, and only what the
 * ingest reads. `webkitRelativePath` is `<picked>/<sub>/.../<file>`.
 */
export function folderSources(files: File[]): File[] {
  const rel = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
  const visible = files.filter((f) => !rel(f).split("/").some((p) => p.startsWith(".")));
  const inRaw = visible.filter((f) => rel(f).split("/")[1] === "raw");
  return (inRaw.length ? inRaw : visible).filter((f) => readable(f.name));
}

/** The key that carries "ingest what was held" across the restart onto the new knowledge base (its id). */
export const KB_INGEST_AFTER_SWITCH = "kb-new-ingest";

/**
 * Name, id and kit of a new knowledge base, and optionally its sources: dropped or chosen files, a chosen folder (its
 * raw/ when it has one) or the path of a folder on this machine. The id follows the name until it is edited by hand.
 * With sources the server holds them for the ingest, and `onOpen` (when given) moves the app onto the new knowledge
 * base, where the Ingest screen reads them (`StagedSources`).
 */
export function NewKbForm({ onDone, onCancel, onOpen }: { onDone: (id: string) => void; onCancel: () => void; onOpen?: (id: string) => void }) {
  const ds = useDataSource();
  const qc = useQueryClient();
  const kits = useApiQuery(["kb-kits"], (d) => d.listKbKits(), { staleTime: Infinity, retry: false });
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [idEdited, setIdEdited] = useState(false);
  const [kit, setKit] = useState("base");
  const [files, setFiles] = useState<File[]>([]);
  const [folder, setFolder] = useState("");
  const [over, setOver] = useState(false);
  const [held, setHeld] = useState<T.KbNew | null>(null);
  const pickFiles = useRef<HTMLInputElement>(null);
  const pickFolder = useRef<HTMLInputElement>(null);
  const hasSources = files.length > 0 || folder.trim().length > 0;
  const addFiles = (list: File[]) => {
    const keep = list.filter((f) => readable(f.name));
    setFiles((prev) => [...prev, ...keep.filter((f) => !prev.some((p) => p.name === f.name && p.size === f.size))].slice(0, MAX_KB_SOURCES));
    if (keep.length) setFolder("");
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    addFiles(Array.from(e.dataTransfer.files));
  };
  const create = useMutation({
    mutationFn: async () => {
      if (!hasSources) return { list: await ds.createKb({ id, name: name.trim(), kit }), held: null };
      const out = await ds.createKbWithSources({ id, name: name.trim(), kit, ...(folder.trim() ? { folder: folder.trim() } : { files }) });
      return { list: null, held: out };
    },
    onSuccess: ({ list, held: out }) => {
      if (list) qc.setQueryData(["kb-list"], list);
      else void qc.invalidateQueries({ queryKey: ["kb-list"] });
      if (out && out.staged.length && onOpen) {
        setHeld(out);
        onOpen(out.id);
        return;
      }
      if (out) return setHeld(out);
      onDone(id);
    },
  });
  const chosen = kits.data?.kits.find((k) => k.id === kit);

  return (
    <form
      aria-label="New knowledge base"
      className="mt-1 space-y-2 rounded-md border p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (id && !create.isPending) create.mutate();
      }}
    >
      <label className="block text-xs text-muted-foreground">
        Name
        <Input
          autoFocus
          value={name}
          placeholder="Productivity"
          className="mt-0.5 h-8"
          onChange={(e) => {
            setName(e.target.value);
            if (!idEdited) setId(kbIdFrom(e.target.value));
          }}
        />
      </label>
      <div className="flex gap-2">
        <label className="block min-w-0 flex-1 text-xs text-muted-foreground">
          Id (folder name)
          <Input
            value={id}
            placeholder="productivity"
            className="mt-0.5 h-8"
            onChange={(e) => {
              setIdEdited(true);
              setId(e.target.value);
            }}
          />
        </label>
        <label className="block w-36 shrink-0 text-xs text-muted-foreground">
          Kit
          <select
            value={kit}
            onChange={(e) => setKit(e.target.value)}
            className="mt-0.5 h-8 w-full rounded-md border bg-transparent px-2 text-sm text-foreground"
          >
            {(kits.data?.kits ?? [{ id: "base", description: "" }]).map((k) => (
              <option key={k.id} value={k.id}>
                {k.id}
              </option>
            ))}
          </select>
        </label>
      </div>
      {chosen?.description && <p className="text-xs text-muted-foreground">{chosen.description}</p>}
      <div
        role="button"
        tabIndex={0}
        aria-label="Drop sources here, or choose files"
        data-over={over || undefined}
        onClick={() => pickFiles.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && pickFiles.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`flex cursor-pointer flex-col items-center gap-0.5 rounded-md border border-dashed px-2 py-3 text-center text-xs ${over ? "border-primary bg-accent" : "hover:border-primary/60"}`}
      >
        <Upload aria-hidden className="size-4 text-muted-foreground" />
        <span>Drop sources here (optional)</span>
        <span className="text-muted-foreground">PDF, Markdown, text or HTML · up to {MAX_KB_SOURCES}</span>
        <input
          ref={pickFiles}
          type="file"
          multiple
          hidden
          data-testid="kb-new-files"
          accept={KB_SOURCE_EXTS.join(",")}
          onChange={(e) => addFiles(Array.from(e.target.files ?? []))}
        />
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => pickFolder.current?.click()}>
          <FolderOpen aria-hidden /> Choose a folder
        </Button>
        <input
          ref={pickFolder}
          type="file"
          hidden
          multiple
          {...({ webkitdirectory: "" } as Record<string, string>)}
          onChange={(e) => {
            setFiles([]);
            addFiles(folderSources(Array.from(e.target.files ?? [])));
          }}
        />
        <Input
          value={folder}
          aria-label="Or the path of a folder on this machine"
          placeholder="or a folder path, e.g. ~/papers"
          className="h-8 min-w-0 flex-1"
          onChange={(e) => {
            setFolder(e.target.value);
            if (e.target.value) setFiles([]);
          }}
        />
      </div>
      {files.length > 0 && (
        <p data-testid="kb-new-picked" className="text-xs text-muted-foreground">
          {files.length} {files.length === 1 ? "source" : "sources"}: {files.slice(0, 4).map((f) => f.name).join(", ")}
          {files.length > 4 ? ", …" : ""}{" "}
          <button type="button" className="underline underline-offset-2" onClick={() => setFiles([])}>
            clear
          </button>
        </p>
      )}
      {held && (
        <p role="status" className="text-xs text-muted-foreground">
          {held.staged.length
            ? onOpen
              ? `${held.name} is made with ${held.staged.length} held ${held.staged.length === 1 ? "source" : "sources"}; the app opens it to ingest them.`
              : `${held.name} is made with ${held.staged.length} held ${held.staged.length === 1 ? "source" : "sources"}: switch to it to ingest them.`
            : `${held.name} is made, but none of the sources can be ingested.`}
          {held.skipped.length > 0 && ` Skipped: ${held.skipped.map((s) => `${s.name} (${s.why})`).join(", ")}.`}
        </p>
      )}
      {create.isError && (
        <p role="alert" className="text-xs text-destructive">
          {message(create.error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!id || create.isPending || !!held}>
          {create.isPending ? "Creating…" : hasSources ? (onOpen ? "Create, open and ingest" : "Create") : "Create"}
        </Button>
      </div>
    </form>
  );
}

/**
 * The Ingest screen's line for sources held for this knowledge base (made by the New knowledge base form). Arriving
 * right after that form moved the app here (`KB_INGEST_AFTER_SWITCH` names this knowledge base) starts the ingest at
 * once; otherwise the line offers it. Each source becomes one ingest job whose pages come back as a proposal on Review.
 */
export function StagedSources() {
  const ds = useDataSource();
  const qc = useQueryClient();
  const kb = useApiQuery(["kb"], (d) => d.getKb(), { staleTime: 60_000 });
  const staged = useApiQuery(["kb-staged"], (d) => d.getStagedSources(), { retry: false });
  const run = useMutation({
    mutationFn: () => ds.ingestStaged(),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["kb-staged"] }),
  });
  const auto = useRef(false);
  const files = staged.data?.files ?? [];
  useEffect(() => {
    const id = kb.data?.id;
    if (auto.current || !id || !files.length || sessionStorage.getItem(KB_INGEST_AFTER_SWITCH) !== id) return;
    auto.current = true;
    sessionStorage.removeItem(KB_INGEST_AFTER_SWITCH);
    run.mutate();
  }, [kb.data?.id, files.length, run]);

  if (run.data) {
    const n = run.data.jobs.length;
    return (
      <div role="status" className="rounded-md border bg-card px-3 py-2 text-sm">
        {n ? `${n} ${n === 1 ? "source is" : "sources are"} being read. Each one comes back as a proposal on Review.` : "No source was started."}
        {run.data.failed.length > 0 && (
          <ul className="mt-1 text-xs text-destructive">
            {run.data.failed.map((f) => (
              <li key={f.name}>
                {f.name}: {f.error}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  if (!files.length) return null;
  return (
    <div className="flex items-center gap-3 rounded-md border bg-card px-3 py-2 text-sm">
      <span className="min-w-0 flex-1">
        {files.length} {files.length === 1 ? "source is" : "sources are"} held for this knowledge base:{" "}
        <span className="text-muted-foreground">{files.slice(0, 4).join(", ")}{files.length > 4 ? ", …" : ""}</span>
      </span>
      {run.isError && (
        <span role="alert" className="text-xs text-destructive">
          {message(run.error)}
        </span>
      )}
      <Button size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
        {run.isPending ? "Starting…" : "Ingest them"}
      </Button>
    </div>
  );
}
