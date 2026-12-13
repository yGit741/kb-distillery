import { Mic, Plus, SendHorizontal, Square, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { link } from "@/lib/links";
import { cn } from "@/lib/utils";
import { useChatFull } from "./chatFullStore";
import { linkMentions, matchPages, openMention, withAttachments } from "./mentions";
import { marksContext } from "./replay";
import { useReplay } from "./replayStore";
import { commandOf, DEFAULT_MODE, modeMatches, type Prompt } from "@/features/chat/prompts";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, pastedName, uploadAttachment } from "@/features/chat/attachments";

interface Shot {
  key: string;
  name: string;
  url: string;
  status: "uploading" | "ready" | "error";
  id?: string;
  error?: string;
}

const MAX_FILE = 200_000;
/** All files on one message together: more than this would swamp the model's context. */
export const MAX_ATTACHED = 500_000;
const MAX_BOX = 160;

const readText = (f: File): Promise<string> =>
  typeof f.text === "function"
    ? f.text()
    : new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result ?? ""));
        r.onerror = () => reject(r.error);
        r.readAsText(f);
      });

interface Props {
  text: string;
  setText: (t: string) => void;
  busy: boolean;
  box: RefObject<HTMLTextAreaElement | null>;
  /** the text, and the ids of the images uploaded for it */
  onSend: (text: string, attachments: string[]) => void;
  onStop: () => void;
  /** flag `chat-full`: attach files and mention pages with @ */
  rich: boolean;
  /** the chat modes: `/` lists them, a pick becomes the mode of the next messages */
  modes?: Prompt[];
  mode?: string;
  onMode?: (id: string) => void;
  /** agent mode: the chat's attachment session; with it, images can be pasted, dropped or attached */
  attachSession?: string;
}

/**
 * The composer of the chat panel. With `rich` (flag `chat-full`) the plus attaches text files (sent inline) and
 * typing `@` completes a page of the graph; a node clicked on the graph inserts its `@page` (see GraphScreen).
 */
export function SparkComposer({ text, setText, busy, box, onSend, onStop, rich, modes = [], mode = DEFAULT_MODE, onMode, attachSession }: Props) {
  const pages = useChatFull((s) => s.pages);
  const file = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const [shots, setShots] = useState<Shot[]>([]);
  const uploading = shots.some((s) => s.status === "uploading");

  const addImages = (list: File[]) => {
    if (!attachSession) return;
    for (const f of list) {
      if (f.size > MAX_IMAGE_BYTES) {
        setProblem(`${f.name || "The image"} is larger than 20 MB.`);
        continue;
      }
      const name = pastedName(f);
      const key = `${name}:${Math.random().toString(36).slice(2)}`;
      setShots((cur) => [...cur, { key, name, url: URL.createObjectURL(f), status: "uploading" }]);
      uploadAttachment(attachSession, f, name).then(
        (u) => setShots((cur) => cur.map((s) => (s.key === key ? { ...s, status: "ready", id: u.id } : s))),
        (e: Error) => setShots((cur) => cur.map((s) => (s.key === key ? { ...s, status: "error", error: e.message } : s))),
      );
    }
  };
  const dropShot = (key: string) =>
    setShots((cur) => {
      const s = cur.find((x) => x.key === key);
      if (s) URL.revokeObjectURL(s.url);
      return cur.filter((x) => x.key !== key);
    });
  const imagesOf = (list: FileList | null | undefined) => Array.from(list ?? []).filter((f) => IMAGE_TYPES.includes(f.type));
  const [problem, setProblem] = useState("");
  const [idx, setIdx] = useState(0);
  const [dismissed, setDismissed] = useState("");
  // marks placed in a replay (a page the agent missed, a citation to re-check): chips here, context on the next send
  const missed = useReplay((s) => s.missed);
  const bad = useReplay((s) => s.bad);

  // the box grows with its text up to MAX_BOX px, then scrolls
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_BOX)}px`;
    el.style.overflowY = el.scrollHeight > MAX_BOX ? "auto" : "hidden";
  }, [text, box]);

  const mention = rich ? openMention(text) : null;
  const options = mention && dismissed !== text ? matchPages(pages, mention.query) : [];
  const modeOptions = onMode && !options.length && dismissed !== text ? modeMatches(modes, text) : [];
  const active = modes.find((p) => p.id === mode);

  const insert = (id: string) => {
    if (!mention) return;
    setText(`${text.slice(0, mention.start)}@${id} `);
    setIdx(0);
    box.current?.focus();
  };

  const chooseMode = (id: string) => {
    onMode?.(id);
    setText("");
    setIdx(0);
    box.current?.focus();
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const ready = shots.filter((s) => s.status === "ready");
    // never send as if an image were attached when its upload failed: the answer would talk about a missing picture
    if (shots.some((s) => s.status === "error")) {
      setProblem("An image did not upload. Remove it, or attach it again, before sending.");
      return;
    }
    const q = text.trim() || (ready.length ? "What does this show?" : "");
    if (!q || uploading) return;
    const label = (id: string) => link(id, pages.find((p) => p.id === id)?.title || id);
    const context = busy ? "" : marksContext(missed, bad, label); // a send ignored while busy keeps the marks
    const body = rich ? withAttachments(linkMentions(q, pages), files) : q;
    const named = ready.length ? `${body}\n\n${ready.map((s) => `[image: ${s.name}]`).join(" ")}` : body;
    onSend(context ? `${named}\n\n${context}` : named, ready.map((s) => s.id!));
    if (!busy) useReplay.getState().clearMarks();
    setFiles([]);
    shots.forEach((s) => URL.revokeObjectURL(s.url));
    setShots([]);
    setProblem("");
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (modeOptions.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setIdx((i) => (e.key === "ArrowDown" ? (i + 1) % modeOptions.length : (i - 1 + modeOptions.length) % modeOptions.length));
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
        e.preventDefault();
        chooseMode(modeOptions[Math.min(idx, modeOptions.length - 1)]!.id);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(text);
        return;
      }
    }
    if (options.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setIdx((i) => (e.key === "ArrowDown" ? (i + 1) % options.length : (i - 1 + options.length) % options.length));
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
        e.preventDefault();
        insert(options[Math.min(idx, options.length - 1)]!.id);
        return;
      }
      if (e.key === "Escape") {
        // the list closes first; a second Escape reaches the panel
        e.preventDefault();
        e.stopPropagation();
        setDismissed(text);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const attach = async (list: FileList | null) => {
    if (!list) return;
    const imgs = attachSession ? imagesOf(list) : [];
    if (imgs.length) addImages(imgs);
    // text files are inlined only by the rich composer; here a text file would show a chip and never be sent
    const others = Array.from(list).filter((f) => !imgs.includes(f));
    const texts = rich ? others : [];
    if (!rich && others.length) setProblem("Only images can be attached here.");
    const added: { name: string; text: string }[] = [];
    let total = files.reduce((n, f) => n + f.text.length, 0);
    for (const f of texts) {
      if (f.size > MAX_FILE) {
        setProblem(`${f.name} is larger than 200 KB; attach a text file under that.`);
        continue;
      }
      try {
        const t = await readText(f);
        if (t.includes("\u0000")) throw new Error("binary");
        if (total + t.length > MAX_ATTACHED) {
          setProblem(`${f.name} would take the attachments over 500 KB together; remove a file first.`);
          continue;
        }
        total += t.length;
        added.push({ name: f.name, text: t });
        setProblem("");
      } catch {
        setProblem(`${f.name} is not a text file; only text files can be attached.`);
      }
    }
    if (added.length) setFiles((cur) => [...cur, ...added]);
    if (file.current) file.current.value = "";
  };

  return (
    <div className="relative flex flex-col gap-1.5">
      {options.length > 0 && (
        <ul role="listbox" aria-label="Pages" data-testid="mention-list" className="absolute inset-x-0 bottom-full z-10 mb-1 overflow-hidden rounded-xl border bg-card py-1 shadow-[var(--shadow)]">
          {options.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === idx}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(p.id)}
                className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px]", i === idx ? "bg-secondary" : "hover:bg-secondary/60")}
              >
                <span className="min-w-0 flex-1 truncate">{p.title || p.id}</span>
                <small className="shrink-0 text-[11px] text-muted-foreground">@{p.id}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {modeOptions.length > 0 && (
        <ul role="listbox" aria-label="Modes" data-testid="mode-list" className="absolute inset-x-0 bottom-full z-10 mb-1 overflow-hidden rounded-xl border bg-card py-1 shadow-[var(--shadow)]">
          {modeOptions.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === idx}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => chooseMode(p.id)}
                className={cn("flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-[13px]", i === idx ? "bg-secondary" : "hover:bg-secondary/60")}
              >
                <span className="shrink-0 font-medium">/{commandOf(p)}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.description || p.title}</span>
                {p.id === mode && <small className="shrink-0 text-[11px] text-muted-foreground">current</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {onMode && active && active.id !== DEFAULT_MODE && (
        <div className="flex px-1">
          <span data-testid="mode-chip" className="flex items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1 text-xs">
            <span>{active.title}</span>
            <button type="button" aria-label={`Back to ${modes.find((p) => p.id === DEFAULT_MODE)?.title ?? "Ask"}`} className="grid size-5 place-items-center rounded-full hover:bg-background" onClick={() => onMode(DEFAULT_MODE)}>
              <X aria-hidden className="size-3" strokeWidth={1.8} />
            </button>
          </span>
        </div>
      )}
      {shots.length > 0 && (
        <ul aria-label="Attached images" data-testid="attached-images" className="flex flex-wrap gap-1.5 px-1">
          {shots.map((s) => (
            <li key={s.key} className="relative" title={s.error ? `${s.name}: ${s.error}` : s.name}>
              <img src={s.url} alt={s.name} className={cn("h-14 w-20 rounded-lg border object-cover", s.status === "uploading" && "opacity-50", s.status === "error" && "border-bad opacity-60")} />
              {s.status === "uploading" && <span className="absolute inset-x-0 bottom-0.5 text-center text-[10px] text-muted-foreground">uploading…</span>}
              {s.status === "error" && <span className="absolute inset-x-0 bottom-0.5 text-center text-[10px] text-bad">failed</span>}
              <button type="button" aria-label={`Remove ${s.name}`} className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border bg-card hover:bg-secondary" onClick={() => dropShot(s.key)}>
                <X aria-hidden className="size-3" strokeWidth={1.8} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul aria-label="Attached files" className="flex flex-wrap gap-1.5 px-1">
          {files.map((f, i) => (
            <li key={`${f.name}:${i}`} className="flex items-center gap-1 rounded-full bg-secondary py-0.5 pl-2.5 pr-1 text-xs">
              <span className="max-w-40 truncate">{f.name}</span>
              <button type="button" aria-label={`Remove ${f.name}`} className="grid size-5 place-items-center rounded-full hover:bg-background" onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}>
                <X aria-hidden className="size-3" strokeWidth={1.8} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {(missed.length > 0 || bad.length > 0) && (
        <ul aria-label="Marks from the replay" data-testid="replay-chips" className="flex flex-wrap gap-1.5 px-1">
          {[...missed.map((id) => ({ id, kind: "Missed" })), ...bad.map((id) => ({ id, kind: "Bad citation" }))].map((m) => {
            const name = pages.find((p) => p.id === m.id)?.title || m.id;
            return (
              <li key={`${m.kind}:${m.id}`} className="flex items-center gap-1 rounded-full bg-secondary py-0.5 pl-2.5 pr-1 text-xs">
                <span className="text-muted-foreground">{m.kind}</span>
                <span className="max-w-40 truncate">{name}</span>
                <button type="button" aria-label={`Remove the ${m.kind.toLowerCase()} mark on ${name}`} className="grid size-5 place-items-center rounded-full hover:bg-background" onClick={() => useReplay.getState().unmark(m.id)}>
                  <X aria-hidden className="size-3" strokeWidth={1.8} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {problem && (
        <p role="alert" className="px-1 text-xs text-bad">
          {problem}
        </p>
      )}
      <form
        onSubmit={submit}
        onDragOver={(e) => {
          if (attachSession && Array.from(e.dataTransfer.items).some((i) => i.kind === "file")) e.preventDefault();
        }}
        onDrop={(e) => {
          const imgs = imagesOf(e.dataTransfer.files);
          if (!attachSession || !imgs.length) return;
          e.preventDefault();
          addImages(imgs);
        }}
        className="flex items-end gap-1 rounded-[20px] border bg-background px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 rounded-full"
          aria-label="Attach"
          title={attachSession ? (rich ? "Attach an image or a text file (or paste a screenshot)" : "Attach an image (or paste a screenshot)") : rich ? "Attach a text file" : "Attach, coming soon"}
          onClick={() => file.current?.click()}
          disabled={!rich && !attachSession}
        >
          <Plus aria-hidden strokeWidth={1.6} />
        </Button>
        {(rich || attachSession) && <input ref={file} type="file" multiple accept={[attachSession ? IMAGE_TYPES.join(",") : "", rich ? "text/*,.md,.csv,.json,.tsv,.yaml,.yml,.toml,.py,.ts,.tex" : ""].filter(Boolean).join(",")} className="hidden" aria-label="Attach files" data-testid="attach-input" onChange={(e) => void attach(e.target.files)} />}
        <textarea
          ref={box}
          rows={1}
          aria-label="Your message"
          placeholder={onMode ? (rich ? "Ask, or type / for a mode, @ for a page" : "Ask, or type / for a mode") : rich ? "Type @ for a page" : "Ask a question"}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setIdx(0);
          }}
          onKeyDown={onKey}
          onPaste={(e) => {
            const imgs = imagesOf(e.clipboardData.files);
            if (!attachSession || !imgs.length) return;
            e.preventDefault();
            addImages(imgs);
          }}
          className="min-h-8 min-w-0 flex-1 resize-none overflow-hidden bg-transparent py-1.5 text-sm leading-5 outline-none placeholder:text-muted-foreground"
        />
        <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 rounded-full" aria-label="Voice input" title="Voice input is not available yet" disabled>
          <Mic aria-hidden strokeWidth={1.6} />
        </Button>
        {busy ? (
          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 rounded-full" aria-label="Stop" onClick={onStop}>
            <Square aria-hidden strokeWidth={1.6} />
          </Button>
        ) : (
          <Button type="submit" variant="ghost" size="icon" className="size-8 shrink-0 rounded-full" aria-label="Send" disabled={uploading || (!text.trim() && !shots.some((s) => s.status === "ready"))}>
            <SendHorizontal aria-hidden strokeWidth={1.6} />
          </Button>
        )}
      </form>
    </div>
  );
}
