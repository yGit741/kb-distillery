import { useShellStore } from "../shell/shellStore";
import { NEXT_LEVEL, PROTECT_ERROR, useProtect } from "./store";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

beforeEach(() => {
  useProtect.setState({ levels: {} });
  useShellStore.setState({ notice: null });
});

describe("protect store", () => {
  it("loads the levels from GET /api/protect and drops anything that is not a level", async () => {
    const f = vi.fn(async () => json({ pages: { a: "structure", b: "content", c: "bogus" } }));
    await useProtect.getState().load(undefined, f as never);
    expect(f).toHaveBeenCalledWith("/api/protect", expect.anything());
    expect(useProtect.getState().levels).toEqual({ a: "structure", b: "content" });
  });

  it("the lock steps none, structure, content, none", () => {
    expect([NEXT_LEVEL.none, NEXT_LEVEL.structure, NEXT_LEVEL.content]).toEqual(["structure", "content", "none"]);
  });

  it("sets a level at once and POSTs it; none lifts it", async () => {
    const f = vi.fn(async () => json({ ok: true }));
    const p = useProtect.getState().set("a", "structure", f as never);
    expect(useProtect.getState().levels).toEqual({ a: "structure" }); // before the server answered
    await p;
    await useProtect.getState().set("a", "none", f as never);
    expect(useProtect.getState().levels).toEqual({});
    expect(f.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)))).toEqual([
      { slug: "a", level: "structure" },
      { slug: "a", level: "none" },
    ]);
  });

  it("a refused change puts the page back and says so once", async () => {
    useProtect.setState({ levels: { a: "structure" } });
    await useProtect.getState().set("a", "content", (async () => json({ error: "read-only" }, 405)) as never);
    expect(useProtect.getState().levels).toEqual({ a: "structure" });
    expect(useShellStore.getState().notice).toMatchObject({ text: PROTECT_ERROR });
  });
});
