import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { withFlag } from "@/flags/testing";
import { node } from "../fixtures";
import { Inspector } from "../Inspector";
import { useProtect } from "./store";

const n = node("a-page", { title: "A page" });
const inspector = () =>
  withFlag("graph-intent", true, () => {
    render(<Inspector nodes={[n]} byId={new Map([[n.id, n]])} neighbors={new Map()} colorBy="type" revealed={new Set()} pageHref={() => "#"} onClose={() => {}} onClear={() => {}} onFocus={() => {}} onRead={() => {}} onToggleSources={() => {}} />);
  });

beforeEach(() => useProtect.setState({ levels: {} }));
afterEach(() => vi.unstubAllGlobals());

describe("the lock beside the star", () => {
  it("steps the page through structure and content and back, telling the server each time", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    inspector();
    const lock = () => screen.getByRole("button", { name: /protect/i });
    expect(lock()).toHaveAttribute("data-level", "none");
    await userEvent.click(lock());
    expect(lock()).toHaveAttribute("data-level", "structure");
    await userEvent.click(lock());
    expect(lock()).toHaveAttribute("data-level", "content");
    await userEvent.click(lock());
    expect(lock()).toHaveAttribute("data-level", "none");
    expect(f).toHaveBeenCalledTimes(3);
  });
});
