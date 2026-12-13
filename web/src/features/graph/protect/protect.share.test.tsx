import { render, screen } from "@testing-library/react";
import { withFlag } from "@/flags/testing";
import { node } from "../fixtures";
import { Inspector } from "../Inspector";
import { useProtect } from "./store";

vi.mock("@/share/env", () => ({ IS_SHARE: true, SHARE_PROFILE: "public" }));

const n = node("a-page", { title: "A page" });

describe("protection on the share build", () => {
  it("reads the baked levels and shows only the mark", async () => {
    globalThis.KB_EMBEDDED = { protected: { "a-page": "content", other: "nope" } } as never;
    await useProtect.getState().load();
    expect(useProtect.getState().levels).toEqual({ "a-page": "content" });
    withFlag("graph-intent", true, () => {
      render(<Inspector nodes={[n]} byId={new Map([[n.id, n]])} neighbors={new Map()} colorBy="type" revealed={new Set()} pageHref={() => "#"} onClose={() => {}} onClear={() => {}} onFocus={() => {}} onRead={() => {}} onToggleSources={() => {}} />);
    });
    expect(screen.getByRole("img", { name: "Content protected" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /protect/i })).toBeNull();
    globalThis.KB_EMBEDDED = undefined;
  });
});
