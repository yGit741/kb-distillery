import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useGraphUi } from "../store";
import { ArrangeControl } from "./ArrangeControl";
import { ARRANGE_OPTIONS } from "./layouts";

beforeEach(() => useGraphUi.setState({ arrange: "web", arrangeCentre: null }));

const opener = () => screen.getByRole("button", { name: /^Arrange: / });
const openMenu = async () => {
  await userEvent.click(opener());
  return screen.getByRole("menu", { name: "Arrange the pages" });
};

describe("ArrangeControl", () => {
  it("names the arrangement on screen and lists every one with what it answers", async () => {
    render(<ArrangeControl timeline centre={null} />);
    expect(opener()).toHaveAccessibleName("Arrange: Web");
    expect(screen.queryByRole("menu")).toBeNull();
    const menu = await openMenu();
    const items = within(menu).getAllByRole("menuitemradio");
    expect(items.map((b) => b.querySelector("span span")?.textContent)).toEqual(ARRANGE_OPTIONS.map((o) => o.label));
    for (const o of ARRANGE_OPTIONS) expect(menu).toHaveTextContent(o.hint);
    expect(items.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.querySelector("span span")?.textContent)).toEqual(["Web"]);
  });

  it("choosing one arranges the pages and closes the list", async () => {
    render(<ArrangeControl timeline centre="idea-margin" />);
    await userEvent.click(within(await openMenu()).getByRole("menuitemradio", { name: /^Islands/ }));
    expect(useGraphUi.getState().arrange).toBe("islands");
    // only Orbit has a centre
    expect(useGraphUi.getState().arrangeCentre).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(opener()).toHaveAccessibleName("Arrange: Islands");
  });

  it("Orbit takes the selected page as its centre, and the most linked page when nothing is selected", async () => {
    const { rerender } = render(<ArrangeControl timeline centre="idea-margin" />);
    await userEvent.click(within(await openMenu()).getByRole("menuitemradio", { name: /^Orbit/ }));
    expect(useGraphUi.getState()).toMatchObject({ arrange: "orbit", arrangeCentre: "idea-margin" });
    rerender(<ArrangeControl timeline centre={null} />);
    await userEvent.click(within(await openMenu()).getByRole("menuitemradio", { name: /^Orbit/ }));
    expect(useGraphUi.getState().arrangeCentre).toBeNull();
  });

  it("offers the timeline only to a library with dates, and keeps it listed while it is on screen", async () => {
    const { rerender } = render(<ArrangeControl timeline={false} centre={null} />);
    expect(within(await openMenu()).queryByRole("menuitemradio", { name: /^Timeline/ })).toBeNull();
    useGraphUi.setState({ arrange: "timeline" });
    rerender(<ArrangeControl timeline={false} centre={null} />);
    expect(within(screen.getByRole("menu")).getByRole("menuitemradio", { name: /^Timeline/ })).toHaveAttribute("aria-checked", "true");
  });

  it("closes on Escape and on a press outside it", async () => {
    render(<ArrangeControl timeline centre={null} />);
    await openMenu();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    await openMenu();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("copies a link to the look on screen, and says so", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ArrangeControl timeline centre={null} link={() => "https://kb.example/app/graph?look=islands.dark"} />);
    const menu = await openMenu();
    fireEvent.click(within(menu).getByRole("menuitem", { name: /copy a link to this look/i }));
    await waitFor(() => expect(within(menu).getByRole("menuitem")).toHaveTextContent("Link copied"));
    expect(writeText).toHaveBeenCalledWith("https://kb.example/app/graph?look=islands.dark");
  });

  it("has no link row where no link can be made", async () => {
    render(<ArrangeControl timeline centre={null} />);
    expect(within(await openMenu()).queryByRole("menuitem")).toBeNull();
  });
});
