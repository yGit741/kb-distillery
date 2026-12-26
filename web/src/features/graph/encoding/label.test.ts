import { node } from "../fixtures";
import { entrySubject, labelText, shortTitle } from "./label";

describe("a numbered entry of a series", () => {
  it("is named by its subject, not by its number", () => {
    expect(entrySubject("Daily #61 – PonderNet: Learning to Ponder")).toBe("PonderNet: Learning to Ponder");
    expect(entrySubject("Daily Paper Review #411 - An Empirical Model of Large-Batch Training")).toBe("An Empirical Model of Large-Batch Training");
    expect(entrySubject("Episode #7 — Why transformers")).toBe("Why transformers");
  });

  it("leaves every other title as it is", () => {
    for (const title of ["Attention Is All You Need", "GPT-4 – a system card", "Issue #12", "#12 – untitled lead", "C# – a language"]) expect(entrySubject(title)).toBe(title);
  });

  it("gives the graph a short name that says what the entry is about", () => {
    const review = node("paper-2021-pondernet", { type: "paper", layer: "source", title: "Daily #61 – PonderNet: Learning to Ponder" });
    expect(shortTitle(review, "short")).toBe("PonderNet");
    expect(labelText(review, "short", 28)).toBe("PonderNet");
    // the title as written is still there when asked for
    expect(shortTitle(review, "title")).toBe("Daily #61 – PonderNet: Learning to Ponder");
    expect(shortTitle(review, "short", true)).toBe("Daily #61 – PonderNet: Learning to Ponder");
  });
});
