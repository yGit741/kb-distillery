// The owner's design contract as failing tests: only clear-cut rules, never taste. Rule IDs (C1, A1, ...) are the
// contract's. Two halves: the tokens (exact values, contrast, hue separation, type and corner roles) and a scan of
// the app's source for patterns the contract forbids outright. This file lives in src/theme/ because it names
// colour values, which only src/theme/ may do.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const WEB = join(SRC, "..");
const read = (...parts: string[]) => readFileSync(join(...parts), "utf8");

/* ---------- tokens ---------- */

type Tokens = Record<string, string>;

/** Custom properties of every rule whose selector list is exactly made of `wanted` selectors. */
function declarations(css: string, wanted: string[]): Tokens {
  const out: Tokens = {};
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    // the text before a block can still hold an earlier statement (an @import, an @custom-variant): drop it
    const prelude = (m[1] ?? "").split(";").pop() ?? "";
    const selectors = prelude.split(",").map((s) => s.trim());
    if (!selectors.every((s) => wanted.includes(s))) continue;
    for (const d of (m[2] ?? "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1] as string] = (d[2] as string).trim();
  }
  return out;
}

const indexCss = read(SRC, "index.css");
const surfacesCss = read(SRC, "theme", "surfaces.css");
const tokensCss = read(SRC, "theme", "tokens.css");
const LIGHT: Tokens = { ...declarations(surfacesCss, [":root"]), ...declarations(tokensCss, [":root"]) };
// `:root.dark` in surfaces.css outranks `.dark` in tokens.css, so it is applied last
const DARK: Tokens = { ...LIGHT, ...declarations(tokensCss, [".dark"]), ...declarations(surfacesCss, [":root.dark", ".dark"]) };
const THEME_BLOCK: Tokens = declarations(indexCss, ["@theme inline"]);

type Rgba = [number, number, number, number];

function parse(value: string, tokens: Tokens): Rgba {
  const v = value.trim();
  let m = /^#([0-9a-f]{6})$/i.exec(v);
  if (m?.[1]) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  m = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?\s*\)$/i.exec(v);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  m = /^color-mix\(in srgb,\s*var\((--[\w-]+)\)\s+([\d.]+)%,\s*transparent\)$/i.exec(v);
  if (m?.[1]) {
    const base = parse(tokens[m[1]] ?? "", tokens);
    return [base[0], base[1], base[2], Number(m[2]) / 100];
  }
  throw new Error(`design contract: cannot read the colour "${value}"`);
}

const over = (top: Rgba, ground: Rgba): Rgba => [
  top[0] * top[3] + ground[0] * (1 - top[3]),
  top[1] * top[3] + ground[1] * (1 - top[3]),
  top[2] * top[3] + ground[2] * (1 - top[3]),
  1,
];
const tint = (c: Rgba, alpha: number): Rgba => [c[0], c[1], c[2], alpha];

function luminance([r, g, b]: Rgba): number {
  const f = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
function hueAndSaturation([r, g, b]: Rgba): { hue: number; saturation: number } {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const d = max - min;
  if (d === 0) return { hue: 0, saturation: 0 };
  const l = (max + min) / 2;
  const saturation = d / (1 - Math.abs(2 * l - 1));
  const hue = max === x ? ((y - z) / d) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return { hue: (hue * 60 + 360) % 360, saturation };
}

const THEMES: [string, Tokens][] = [
  ["light", LIGHT],
  ["dark", DARK],
];
const STATUS = ["--ok", "--warn", "--bad", "--running"];

describe("design contract: tokens", () => {
  it("has the contract's grounds, ink, accent and status colours [C1 C2 C3 C5 C6]", () => {
    expect(LIGHT).toMatchObject({
      "--background": "#f1ede3",
      "--card": "#faf7f0",
      "--popover": "#fffdf8",
      "--foreground": "#1c1a16",
      "--primary": "#2456c7",
      "--border": "#e0dacb",
      "--ok": "#056b38",
      "--warn": "#844c00",
      "--bad": "#a3251a",
      "--running": "#555e6a",
    });
    expect(DARK).toMatchObject({
      "--background": "#12100d",
      "--card": "#1a1713",
      "--popover": "#231f1a",
      "--foreground": "#ece7de",
      "--primary": "#8fb0ff",
      "--border": "#342e27",
      "--ok": "#3ecf8e",
      "--warn": "#f0a63a",
      "--bad": "#f37b70",
      "--running": "#aeb6c1",
    });
  });

  it.each(THEMES)("keeps text readable on every ground it sits on (%s)", (_name, t) => {
    const c = (name: string) => parse(t[name] ?? "", t);
    const grounds = [c("--background"), c("--card"), c("--popover")];
    const checks: [string, Rgba, Rgba][] = [];
    for (const g of grounds) {
      checks.push(["text", c("--foreground"), g]);
      checks.push(["muted text", c("--muted-foreground"), g]);
      checks.push(["muted text on the muted surface", c("--muted-foreground"), over(c("--muted"), g)]);
      checks.push(["accent text", c("--primary"), g]);
      checks.push(["accent text on its own tint", c("--primary"), over(c("--accent-soft"), g)]);
      for (const s of STATUS) {
        checks.push([`${s} text`, c(s), g]);
        checks.push([`${s} text on its own pill`, c(s), over(tint(c(s), 0.15), g)]);
      }
    }
    checks.push(["text on a solid accent", c("--primary-foreground"), c("--primary")]);
    const failing = checks.filter(([, fg, bg]) => contrast(fg, bg) < 4.5).map(([what, fg, bg]) => `${what}: ${contrast(fg, bg).toFixed(2)}`);
    expect(failing).toEqual([]);
  });

  it.each(THEMES)("never gives a status the accent's hue (%s) [C6]", (_name, t) => {
    const accent = hueAndSaturation(parse(t["--primary"] ?? "", t)).hue;
    for (const s of STATUS) {
      const { hue, saturation } = hueAndSaturation(parse(t[s] ?? "", t));
      if (saturation < 0.25) continue; // a neutral has no hue to confuse with the accent
      const gap = Math.min(Math.abs(hue - accent), 360 - Math.abs(hue - accent));
      expect(gap, `${s} is ${gap.toFixed(0)} degrees from the accent`).toBeGreaterThanOrEqual(25);
    }
  });

  it("gives each type role its face and a real fallback [T1 T2 T3]", () => {
    expect(LIGHT["--font-serif"]).toMatch(/^"Zodiak",.*\bserif$/);
    expect(LIGHT["--font-sans"]).toMatch(/^"Synonym",.*\bsans-serif$/);
    expect(LIGHT["--font-mono"]).toMatch(/^"JetBrains Mono",.*\bmonospace$/);
  });

  it("has soft corners: 7px controls, 10px cards and pills, 12px frames [S4]", () => {
    expect(THEME_BLOCK["--radius-md"]).toBe("7px");
    expect(LIGHT["--radius"]).toBe("0.625rem");
    expect(THEME_BLOCK["--radius-lg"]).toBe("var(--radius)");
    expect(THEME_BLOCK["--radius-xl"]).toBe("12px");
  });

  it("keeps the small-label rule at the weight of a bare th, so a page's own table headers stay as written [T3]", () => {
    // :not() would add its arguments' weight and beat `.kb-prose th`; :where() adds none
    expect(indexCss).toMatch(/\nth:where\(:not\(\[scope="row"\], \.kb-data\)\),\n\.kb-label \{/);
    expect(indexCss).toMatch(/\n\.kb-prose th \{[^}]*text-transform: none;/);
  });

  it("opens light the first time, whatever the system prefers [C1]", () => {
    expect(read(WEB, "index.html")).not.toMatch(/prefers-color-scheme/);
    expect(read(SRC, "theme", "theme.ts")).not.toMatch(/prefers-color-scheme/);
  });
});

/* ---------- source scan ---------- */

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else if (/\.(tsx?|css)$/.test(name)) out.push(path);
  }
  return out;
}

const SELF = join(__dirname, "designContract.test.ts");
const ALL = files(SRC).filter((f) => f !== SELF);
const APP = ALL.filter((f) => !/\.test\.tsx?$/.test(f));
const ALLOW = (rule: string) => new RegExp(`design-rule-allow ${rule}\\b`);

/** Lines of the app's source that match `pattern`, unless that line or one of the three above it carries an
 *  explicit `design-rule-allow <rule>: <reason>` comment. */
function offenders(pattern: RegExp, rule: string, among: string[] = APP): string[] {
  const found: string[] = [];
  for (const file of among) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!pattern.test(line)) return;
      if (lines.slice(Math.max(0, i - 3), i + 1).some((l) => ALLOW(rule).test(l))) return;
      found.push(`${relative(SRC, file)}:${i + 1}`);
    });
  }
  return found;
}

/** Like `offenders`, for a class list written over several lines (a multi-line `cn(...)`): a line matching
 *  `first` whose own text or the two lines after it match `second`. The allow comment may sit up to four lines
 *  above, since the element's opening tag and other props come between it and the class list. */
function pairedOffenders(first: RegExp, second: RegExp, rule: string): string[] {
  const found: string[] = [];
  for (const file of APP) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!first.test(line) || !second.test(lines.slice(i, i + 3).join("\n"))) return;
      if (lines.slice(Math.max(0, i - 4), i + 1).some((l) => ALLOW(rule).test(l))) return;
      found.push(`${relative(SRC, file)}:${i + 1}`);
    });
  }
  return found;
}

describe("design contract: source", () => {
  it("has no emoji or pictographs; words and line icons only [T4]", () => {
    expect(offenders(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u, "T4", ALL)).toEqual([]);
  });

  it("never hides a control until hover [A1]", () => {
    // the hidden state and its hover reveal may sit in one class string or in neighbouring lines of a cn(...)
    const fade = pairedOffenders(/opacity-0\b/, /\bhover(?:\/[\w-]+)?:opacity-100\b/, "A1");
    const fold = pairedOffenders(/(?<![\w:-])(hidden|invisible)\b/, /\bgroup-hover(?:\/[\w-]+)?:(inline|block|flex|grid|visible)\b/, "A1");
    expect([...new Set([...fade, ...fold])]).toEqual([]);
  });

  it("opens menus on click, never on hover [A5]", () => {
    expect(offenders(/onMouseEnter=\{[^}]*\b(setOpen|setMenuOpen|setMenu|openMenu|toggleMenu)\s*\(/, "A5")).toEqual([]);
  });

  it("separates rows with lines, never zebra stripes [S3]", () => {
    expect(offenders(/\b(even|odd):bg-/, "S3")).toEqual([]);
  });

  it("uses the serif through its roles (h1, .kb-title, page prose), never as a utility [T1]", () => {
    expect(offenders(/\bfont-serif\b/, "T1", APP.filter((f) => f.endsWith(".tsx")))).toEqual([]);
  });

  it("never puts a screen in a centred narrow column; content is full width [S8]", () => {
    // a centred box of 3xl (48rem) or wider, or a fixed px cap of three digits, is a screen column; a small centred
    // control (a search line, a confirm box, a hint) is max-w-md or smaller and stays allowed
    const wide = String.raw`max-w-(?:[3-7]xl|\[\d{3,}px\])`;
    expect(offenders(new RegExp(String.raw`\bmx-auto\b[^"]*\b${wide}|\b${wide}[^"]*\bmx-auto\b`), "S8", APP.filter((f) => f.endsWith(".tsx")))).toEqual([]);
  });

  it("keeps a card at rest a line, and the main button a quiet tint [S5 A7]", () => {
    const card = /export const Card = [\s\S]*?cn\("([^"]*)"/.exec(read(SRC, "components", "ui", "card.tsx"))?.[1] ?? "";
    expect(card).toMatch(/\bborder\b/);
    expect(card).not.toMatch(/shadow/);
    const main = /default: "([^"]*)"/.exec(read(SRC, "components", "ui", "button.tsx"))?.[1] ?? "";
    expect(main).toMatch(/\bbg-accent-soft\b/);
    expect(main).not.toMatch(/\bbg-primary\b(?!\/)/);
  });
});
