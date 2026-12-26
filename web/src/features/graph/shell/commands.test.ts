import { buildCommands, filterCommands, type CommandCtx } from "./commands";
import type { ToolHost } from "../hostContext";

const ctx = (over: Partial<CommandCtx> = {}): CommandCtx => ({
  onFit: () => {},
  onZoom: () => {},
  onReheat: () => {},
  onRefresh: () => {},
  tools: [],
  host: { go: () => {} } as unknown as ToolHost,
  kbs: [],
  share: true,
  ...over,
});

describe("the arrangement commands", () => {
  it("lists every arrangement on offer under View, with its number key, and runs the one chosen", () => {
    const chosen: string[] = [];
    const arranges = [
      { id: "web", name: "Web", key: "1", run: () => chosen.push("web") },
      { id: "hubs", name: "Hubs", key: "3", run: () => chosen.push("hubs") },
    ];
    const commands = buildCommands(ctx({ arranges }));
    const listed = commands.filter((c) => c.id.startsWith("arrange:"));
    expect(listed.map((c) => [c.label, c.group, c.hint])).toEqual([
      ["Arrange: Web", "View", "1"],
      ["Arrange: Hubs", "View", "3"],
    ]);
    listed[1]!.run();
    expect(chosen).toEqual(["hubs"]);
  });

  it("lists the surprise, the replay and the picture, found by what they do", () => {
    const ran: string[] = [];
    const extras = [
      { id: "surprise", label: "Surprise me", icon: "surprise" as const, keywords: "random lucky orbit page", run: () => ran.push("surprise") },
      { id: "grow", label: "Watch it grow", icon: "play" as const, keywords: "replay play history time order animation", run: () => ran.push("grow") },
      { id: "picture", label: "Save a picture", icon: "picture" as const, keywords: "image png screenshot download export", run: () => ran.push("picture") },
    ];
    const commands = buildCommands(ctx({ extras }));
    for (const [typed, id] of [["surprise", "surprise"], ["replay", "grow"], ["png", "picture"]] as const) expect(filterCommands(commands, typed).map((c) => c.id)).toContain(id);
    commands.find((c) => c.id === "grow")!.run();
    expect(ran).toEqual(["grow"]);
  });

  it("without them the list is as it was", () => {
    const ids = buildCommands(ctx()).map((c) => c.id);
    expect(ids.some((id) => id.startsWith("arrange:"))).toBe(false);
    for (const id of ["surprise", "grow", "picture"]) expect(ids).not.toContain(id);
  });
});
