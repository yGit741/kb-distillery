import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useKb } from "@/lib/store";
import { LayoutPanel } from "../LayoutPanel";
import { useGraphUi } from "../store";
import { ArrangeControl } from "./ArrangeControl";
import { ARRANGE_OPTIONS, ARRANGE_REST } from "./layouts";

beforeEach(() => {
  useGraphUi.setState({ arrange: "web", arrangeCentre: null, arrangeRest: null });
  useKb.getState().clearSelection();
});

const opener = () => screen.getByRole("button", { name: /^Arrange: / });
const openMenu = async () => {
  await userEvent.click(opener());
  return screen.getByRole("menu", { name: "Arrange the pages" });
};

describe("ArrangeControl", () => {
  it("names the arrangement on screen and lists every one with what it answers", async () => {
    render(<ArrangeControl timeline />);
    expect(opener()).toHaveAccessibleName("Arrange: Web");
    expect(screen.queryByRole("menu")).toBeNull();
    const menu = await openMenu();
    const items = within(menu).getAllByRole("menuitemradio");
    expect(items.map((b) => b.querySelector("span span")?.textContent)).toEqual(ARRANGE_OPTIONS.map((o) => o.label));
    for (const o of ARRANGE_OPTIONS) expect(menu).toHaveTextContent(o.hint);
    expect(items.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.querySelector("span span")?.textContent)).toEqual(["Web"]);
  });

  it("choosing one arranges the pages, closes the list and hands the focus back to the button", async () => {
    useKb.getState().setSelection(["idea-margin"]);
    render(<ArrangeControl timeline />);
    await userEvent.click(within(await openMenu()).getByRole("menuitemradio", { name: /^Islands/ }));
    expect(useGraphUi.getState().arrange).toBe("islands");
    // only Orbit has a centre
    expect(useGraphUi.getState().arrangeCentre).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(opener()).toHaveAccessibleName("Arrange: Islands");
    expect(opener()).toHaveFocus();
  });

  it("Orbit takes the one selected page as its centre, and the most linked page when none or several are selected", async () => {
    useKb.getState().setSelection(["idea-margin"]);
    render(<ArrangeControl timeline />);
    await userEvent.click(within(await openMenu()).getByRole("menuitemradio", { name: /^Orbit/ }));
    expect(useGraphUi.getState()).toMatchObject({ arrange: "orbit", arrangeCentre: "idea-margin" });
    useKb.getState().setSelection(["idea-margin", "paper-attention"]);
    await userEvent.click(within(await openMenu()).getByRole("menuitemradio", { name: /^Orbit/ }));
    expect(useGraphUi.getState().arrangeCentre).toBeNull();
    useKb.getState().clearSelection();
    await userEvent.click(within(await openMenu()).getByRole("menuitemradio", { name: /^Orbit/ }));
    expect(useGraphUi.getState().arrangeCentre).toBeNull();
  });

  it("the Layout panel's Arrange chooses the same way: Orbit there is drawn round the selected page too", async () => {
    useKb.getState().setSelection(["idea-margin"]);
    render(<LayoutPanel onReheat={() => {}} onRefresh={() => {}} refreshing={false} stats="" />);
    await userEvent.selectOptions(screen.getByLabelText("Arrange"), "orbit");
    expect(useGraphUi.getState()).toMatchObject({ arrange: "orbit", arrangeCentre: "idea-margin" });
    await userEvent.selectOptions(screen.getByLabelText("Arrange"), "shelves");
    expect(useGraphUi.getState()).toMatchObject({ arrange: "shelves", arrangeCentre: null });
  });

  it("says why a chosen arrangement is not on screen, in the list, on the button and in the Layout panel", async () => {
    useGraphUi.setState({ arrange: "islands", arrangeRest: "map" });
    render(<ArrangeControl timeline />);
    expect(opener()).toHaveAccessibleName("Arrange: Islands, resting in this view");
    expect(within(await openMenu()).getByRole("note")).toHaveTextContent(ARRANGE_REST.map);
    render(<LayoutPanel onReheat={() => {}} onRefresh={() => {}} refreshing={false} stats="" />);
    expect(screen.getAllByText(ARRANGE_REST.map)).toHaveLength(2);
  });

  it("offers the timeline only to a library with dates, and keeps it listed while it is on screen", async () => {
    const { rerender } = render(<ArrangeControl timeline={false} />);
    expect(within(await openMenu()).queryByRole("menuitemradio", { name: /^Timeline/ })).toBeNull();
    act(() => useGraphUi.setState({ arrange: "timeline" }));
    rerender(<ArrangeControl timeline={false} />);
    expect(within(screen.getByRole("menu")).getByRole("menuitemradio", { name: /^Timeline/ })).toHaveAttribute("aria-checked", "true");
  });

  it("closes on Escape and on a press outside it", async () => {
    render(<ArrangeControl timeline />);
    await openMenu();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(opener()).toHaveFocus();
    await openMenu();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps its Escape to itself: the screen behind does not also close Details or drop the selection", async () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    render(<ArrangeControl timeline />);
    await openMenu();
    await userEvent.keyboard("{Escape}");
    expect(behind).not.toHaveBeenCalled();
    // with the list closed, Escape is the screen's again
    await userEvent.keyboard("{Escape}");
    expect(behind).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", behind);
  });

  it("opens on the arrangement in use and moves through the list with the arrow keys, Home and End", async () => {
    useGraphUi.setState({ arrange: "shelves" });
    render(<ArrangeControl timeline link={() => "https://kb.example/app/graph"} />);
    const menu = await openMenu();
    const items = within(menu).getAllByRole("menuitemradio");
    expect(within(menu).getByRole("menuitemradio", { name: /^Shelves/ })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(within(menu).getByRole("menuitemradio", { name: /^Timeline/ })).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    expect(within(menu).getByRole("menuitemradio", { name: /^Islands/ })).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(items[0]).toHaveFocus();
    // round the end: the link row is the last item, and one more step is the first again
    await userEvent.keyboard("{ArrowUp}");
    expect(within(menu).getByRole("menuitem")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(items[0]).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(within(menu).getByRole("menuitem")).toHaveFocus();
  });

  it("copies a link to the look on screen, and says so", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ArrangeControl timeline link={() => "https://kb.example/app/graph?look=islands.dark"} />);
    const menu = await openMenu();
    fireEvent.click(within(menu).getByRole("menuitem", { name: /copy a link to this look/i }));
    await waitFor(() => expect(within(menu).getByRole("menuitem")).toHaveTextContent("Link copied"));
    expect(writeText).toHaveBeenCalledWith("https://kb.example/app/graph?look=islands.dark");
  });

  it("says so when the browser does not let it copy", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) }, configurable: true });
    render(<ArrangeControl timeline link={() => "https://kb.example/app/graph?look=islands.dark"} />);
    const menu = await openMenu();
    fireEvent.click(within(menu).getByRole("menuitem", { name: /copy a link to this look/i }));
    await waitFor(() => expect(within(menu).getByRole("menuitem")).toHaveTextContent("Could not copy the link"));
  });

  it("has no link row where no link can be made", async () => {
    render(<ArrangeControl timeline />);
    expect(within(await openMenu()).queryByRole("menuitem")).toBeNull();
  });
});
