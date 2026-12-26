import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useGrow } from "./grow";
import { GrowBar } from "./GrowBar";

beforeEach(() => act(() => useGrow.getState().stop()));

describe("GrowBar", () => {
  it("shows nothing until a replay is on", () => {
    render(<GrowBar />);
    expect(screen.queryByRole("group", { name: "Watch it grow" })).toBeNull();
  });

  it("says the moment and how many pages are on screen, and how far along that is", () => {
    render(<GrowBar />);
    act(() => {
      useGrow.getState().start();
      useGrow.getState().report({ shown: 212, total: 918, moment: "March 2024" });
    });
    const bar = screen.getByRole("group", { name: "Watch it grow" });
    expect(bar).toHaveTextContent("March 2024");
    expect(bar).toHaveTextContent("212 of 918 pages");
    expect(screen.getByRole("progressbar", { name: "Pages shown" })).toHaveAttribute("aria-valuenow", "212");
    expect(screen.getByRole("progressbar", { name: "Pages shown" })).toHaveAttribute("aria-valuemax", "918");
  });

  it("pauses and goes on, and from the end plays again from the first page", async () => {
    render(<GrowBar />);
    act(() => useGrow.getState().start());
    const run = useGrow.getState().run;
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(useGrow.getState().playing).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(useGrow.getState().playing).toBe(true);
    act(() => useGrow.getState().report({ shown: 918, total: 918, moment: "December 2026", done: true }));
    expect(useGrow.getState().playing).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Play again" }));
    expect(useGrow.getState()).toMatchObject({ on: true, playing: true, done: false, shown: 0, run: run + 1 });
  });

  it("closes from its button", async () => {
    render(<GrowBar />);
    act(() => useGrow.getState().start());
    await userEvent.click(screen.getByRole("button", { name: "Close the replay" }));
    expect(useGrow.getState().on).toBe(false);
    expect(screen.queryByRole("group", { name: "Watch it grow" })).toBeNull();
  });

  it("closes on Escape and keeps that Escape to itself", async () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    render(<GrowBar />);
    act(() => useGrow.getState().start());
    await userEvent.keyboard("{Escape}");
    expect(useGrow.getState().on).toBe(false);
    expect(behind).not.toHaveBeenCalled();
    // with the replay closed, Escape is the screen's again
    await userEvent.keyboard("{Escape}");
    expect(behind).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", behind);
  });

  it("its buttons are big enough to press", () => {
    render(<GrowBar />);
    act(() => useGrow.getState().start());
    for (const b of screen.getAllByRole("button")) expect(b.className).toContain("size-7");
  });
});
