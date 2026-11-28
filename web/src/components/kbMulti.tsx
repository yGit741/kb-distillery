import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useDataSource } from "@/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
export const kbSwitchNav = { reload: (_to: string) => window.location.assign("/app/start") };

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

  const wait = (to: string, since: number) => {
    timer.current = setTimeout(async () => {
      let id: string | null = null;
      try {
        id = (await ds.getKb()).id ?? null;
      } catch {
        id = null; // the old server is gone and the new one is not up yet
      }
      if (gone.current) return;
      if (id === to) return kbSwitchNav.reload(to);
      if (Date.now() - since > kbSwitchTiming.giveUpMs) {
        setSwitching(null);
        setError(
          id
            ? `The switch did not happen: the app still serves ${id}. Its log says why; or start it with: distill launch --kb ${to}`
            : `The app did not come back. Start it again with: distill launch --kb ${to}`,
        );
        return;
      }
      wait(to, since);
    }, kbSwitchTiming.pollMs);
  };

  const start = async (id: string) => {
    if (switching) return;
    setError("");
    try {
      const out = await ds.switchKb(id);
      setSwitching({ to: out.to, name: out.name });
      wait(out.to, Date.now());
    } catch (e) {
      setError(message(e));
    }
  };
  return { switching, error, start };
}

/** Name, id and kit of a new, empty knowledge base. The id follows the name until it is edited by hand. */
export function NewKbForm({ onDone, onCancel }: { onDone: (id: string) => void; onCancel: () => void }) {
  const ds = useDataSource();
  const qc = useQueryClient();
  const kits = useApiQuery(["kb-kits"], (d) => d.listKbKits(), { staleTime: Infinity, retry: false });
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [idEdited, setIdEdited] = useState(false);
  const [kit, setKit] = useState("base");
  const create = useMutation({
    mutationFn: () => ds.createKb({ id, name: name.trim(), kit }),
    onSuccess: (data) => {
      qc.setQueryData(["kb-list"], data);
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
      {create.isError && (
        <p role="alert" className="text-xs text-destructive">
          {message(create.error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!id || create.isPending}>
          {create.isPending ? "Creating…" : "Create"}
        </Button>
      </div>
    </form>
  );
}
