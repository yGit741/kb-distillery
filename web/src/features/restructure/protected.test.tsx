import { render, screen } from "@testing-library/react";
import { useProtect } from "@/features/graph/protect/store";
import { signals } from "@/features/review/Cards";
import { SAMPLE_DECK } from "@/features/review/sample";
import { ProtectedNote } from "./dialogs";

afterEach(() => vi.unstubAllGlobals());

describe("protected pages in restructure and review", () => {
  it("a merge, split or extract that touches a protected page says it waits for the owner", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ pages: { kept: "structure" } }), { status: 200 })));
    render(<ProtectedNote slugs={["kept", "free"]} />);
    expect(await screen.findByRole("note")).toHaveTextContent("kept (structure) is protected");
    expect(screen.getByRole("note")).not.toHaveTextContent("free");
  });

  it("says nothing when no page is protected", () => {
    useProtect.setState({ levels: {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ pages: {} }), { status: 200 })));
    render(<ProtectedNote slugs={["free"]} />);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("a review card on a protected page says to accept it yourself", () => {
    const c = { ...SAMPLE_DECK.cards[0]!, tier: "explicit" as const, protected: "content" as const };
    expect(signals(c)[0]).toEqual({ text: expect.stringContaining("protected page (content)"), tone: "warn" });
    expect(signals({ ...c, protected: null }).some((s) => s.text.includes("protected"))).toBe(false);
  });
});
