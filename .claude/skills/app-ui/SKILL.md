---
name: app-ui
description: >-
  Rules for building screens in the React app under web/ (tokens, components, one palette,
  data-model vocabulary, porting checklist). Use for port a screen, add a screen, frontend,
  app shell, shadcn component, data palette. Do NOT use for wiki edits.
audience: dev
mode: write
---

# app-ui

**LLM tier:** none · **Budget:** 0 tokens

Conventions for `web/` (Vite + React 19 + TypeScript strict + Tailwind v4 + shadcn/ui + TanStack Router/Query + zustand + vitest). Tooling: ships through an `infra/<feature>` PR (`infra-pr`).

## Triggers

- `port the <screen>`, `add a screen`, `frontend`, `app shell`, `app-ui`

## Do NOT

- Edit `wiki/`, `raw/`, `think/`
- Hard-code a colour, a second theme toggle, a second nav, or a second Markdown renderer

## CLI

```bash
pixi run web-install
pixi run web-dev
pixi run web-check
pixi run web-build
pixi run lint-skills
```

## Design contract

The owner's design rules are a contract: `~/.claude/skills/design-system/reference/design-contract.md` (rule IDs such as C3, A1, N9, each with an example and the interview question it came from). Read it before designing a screen; the global `design-system` skill carries the tokens and a live reference page. The clear-cut rules fail as tests in `web/src/theme/designContract.test.ts` (part of `web-check`):

| Rule | What fails |
|---|---|
| C1 C2 C3 C5 C6 | A token that is not the contract's value; a status colour within 25 degrees of the accent's hue |
| contrast | Text, muted text, accent text or a status word below 4.5:1 on any ground, or on its own tint, in either theme |
| T1 T2 T3 | A type role without its face and a real fallback; `font-serif` used as a utility (the serif comes from `h1`, `.kb-title` and page prose) |
| T4 | An emoji or pictograph anywhere under `web/src` (words or lucide line icons instead) |
| A1 | A control hidden until hover (`opacity-0` with `hover:opacity-100`, `hidden` with `group-hover:`) |
| A5 | A menu opened from a mouse-enter handler |
| S3 S4 S5 | Zebra rows; corner tokens other than 7, 10 and 12px; a shadow on `Card` |
| A7 | A solid fill on the main `Button` |

A hover-only label that is not an action (a tooltip, a name that folds away) carries `design-rule-allow A1: <reason>` in a comment on the line above; the test reads it. Never use that comment on an action.

What the tests cannot see and a screen must still follow:

- Row actions always visible, at most three icons, then a "..." at the end of the row; in a toolbar "..." sits far right, apart (A1 to A4). Menus open on click (A5). Right-click only on things with no "..." of their own, such as graph nodes and edges (A6).
- Icon-only controls carry no words: wrap them in `Tip` (`components/ui/tooltip.tsx`), which names them after 0.6 seconds (N9).
- Where an item opens follows the contract's when-to-use table: side panel while browsing a list, dialog for a short guided process, unfold for a quick look, full page for focus (E1).
- Deleting asks first; creating happens in place as a new row; filters are chips; a row is selected by clicking it (E2 to E5).
- A button that confirms keeps its width and cross-fades for about one second (F2 F3). A bar when the time can be estimated, a spinner when it cannot (F1).
- An empty screen is a drawing, one sentence and a whole-area dashed drop target: "Drop a paper or double-click to browse" (F4).
- Content uses the width: never a centred narrow column (S8). Every screen offers a focus mode; tabs never stay in it (N7 N8).
- The graph keeps its own layout, pins and motion (N3 M3): it takes the tokens and nothing else.

## Tokens

- `web/src/theme/tokens.css` holds the shadcn CSS variables (light in `:root`, dark in `.dark`); `web/src/theme/surfaces.css` the grounds. Warm paper by day, warm brown-black by night. ONE accent (`--primary`, cobalt). Chrome status colours are `--ok --warn --bad --running` only; running is neutral because a status never shares the accent's hue. `index.css` keeps the Tailwind mapping, the type roles and the prose styles, and no colour value.
- Type roles: `--font-serif` (Zodiak) for page titles and a page's own section headings, `--font-sans` (Synonym) for everything else, `--font-mono` (JetBrains Mono) for small uppercase labels (`th`, `.kb-label`). The faces are hosted (`web/index.html`); each stack ends in a real fallback.
- Corners: `rounded-md` 7px for controls, `rounded-lg` 10px for cards and pills, `rounded-xl` 12px for frames and dialogs. Shadows (`--shadow`) only on what floats: menus, dialogs, what sits over the graph.
- Buttons are quiet: `default` is a tint of the accent with its border (one main action per view), `secondary` and `outline` are thin outlines, `ghost` for icons.
- Use Tailwind token classes (`bg-card`, `text-muted-foreground`, `border`, `text-primary`). Never a hex value in a component.
- Data colours (type, layer, depth, status, area, raw pile) come from `src/theme/palette.ts` and nowhere else.
- Theme: `src/theme/theme.ts` (zustand, saved in `localStorage` inside try/catch). The app opens light the first time, whatever the OS prefers; a saved choice is kept. The toggle lives in AppShell only.
- Shell: with `ui.data-system-split` on, the places are an icon rail on the left (`Rail` in `AppShell.tsx`) and each place's parts are the tab row on top of its screens. The graph, fixed to the viewport, reads `--rail` to leave the rail its strip, and the rail folds away with the bar.
- Layout: 16px side gutters (`px-4`), no horizontal page scroll at phone width. Wide tables go in an `overflow-x-auto` wrapper.

## Components

- Prefer a shadcn-style primitive in `src/components/ui/`; add new ones there, hand-written in the same style.
- Screens live in `src/features/<screen>/index.tsx` and are discovered by convention in `src/routes/registry.ts` (that list drives nav, palette and router; metadata in `routes/defs.ts`). A screen reads data through `useDataSource()` + TanStack Query, never `fetch` and never globals.
- Every screen handles loading (skeleton), error (message + retry) and empty states.
- Cross-screen client state (selection, drafts) goes in zustand; server state in Query; URL-worthy state in router search params.

## Data-model vocabulary

The frontend speaks the shipped model (schema 1.0, `src/kb_distillery/vault/schema.py` `LAYER_OF`; `src/api/model.ts` mirrors it): every page has a `layer` (`source`, `collection`, `concept`) and a `type` inside it.

- source: paper, part, lecture, article, video, mail, ai-chat, blog-post. Sources alone carry `depth`: `listed`, `easy`, `full`, `deep`.
- collection: book, notebook, course, series, plus aux `scope`.
- concept: idea, topic, question, person, plus aux `distilled-think`.

The backend emits these names directly, so there is no translation layer and no `kind`: palette keys, props, stores, filters, labels and test names use `layer`, `type` and `depth` as the API returns them. Retired words (hub, MOC, reading unit, theme or bare concept as a type, `catalog` as a depth, `digestion-status`) must not appear.

## Rendering rules

1. Loading, empty and error states render inside the same container as the content, so the layout does not jump.
2. A colour tint appears only when a value signals a problem; healthy values stay neutral.
3. Add no controls the spec did not ask for.
4. No Markdown syntax (`**`, backticks, `#`) inside JSX text; use elements, or `<Markdown>` for real Markdown.

## De-duplication rules

1. One control per action, one place per setting. A PR lists the controls it removed or merged.
2. One nav, one theme toggle, one ⌘K palette (all in AppShell). Screens add palette commands by extending the palette, not by opening their own.
3. One `<Markdown>` renderer (Markdown + KaTeX + `[Title](slug.md)` page links) in `src/components/`; chat and pages must not each carry a copy.
4. One data palette; no per-screen colour maps.
5. No re-parenting or clicking hidden legacy buttons: a ported screen has one toolbar.

## Design layers

This skill is the **project** layer. Two global skills sit above it and win on conflict:

1. `ui-principles` — rules that are always right (stability, no overlap, contrast, colour meaning and Stroop,
   one central status/ramp scheme, cognitive load, icon consistency, motion, legends vs data).
2. `ui-taste` — the owner's preferences (calm and soft, minimal chrome, icons chosen from several options,
   modest copy, desktop first).

Precedence: principles > taste > this file > convenience. Before merging a UI PR, run `ui-review` on the changed
screens. Code that still breaks a rule is a backlog item for its own PR, not an exception in this file.

## Graph feature design

The graph (`src/features/graph`) is the app's core view. These rules apply to every view of it and to every
mini-graph embedded elsewhere (Home cards). **A view (story) only chooses what counts as important; it never breaks
a rule below.**

### Graph encoding (the contract; guarded by `features/graph/encoding/consistency.test.ts`)
- **One place knows how a page looks as a node:** `src/features/graph/encoding/` (`spec.ts` marks, geometry, glyphs,
  state rings, label style; `canvas.ts` `drawNode`; `NodeMarkSvg.tsx` `NodeMarkG` / `NodeMarkSvg` / `NodeSwatch` for SVG
  and chips, drawn from the same `GEOMETRY` and `GLYPH_SVG`; `channels.ts`; `GraphLegend.tsx`). Canvas and SVG match.
- **Type = mark, everywhere** (source dot + format glyph, idea ring + dot, topic ring + lines, question ring + "?",
  person initials, collection double ring). Never `typeColor(` for a node and never your own `ctx.arc(` for a node.
- **Every graph has the legend under it** (`GraphLegend`, full or compact): Type row, Sources row, a **titled Colour
  row** ("Colour = theme", "Colour = citation role"), and a Size row when size varies. A surface may colour by
  anything, but only through a `ColorChannel` with a title; area colours come from `areaSlots` (passed explicitly,
  never a global set from another surface).
- **Explorer chips use the same symbols**: titles, links, results, trail, side reader and Home pipeline show
  `NodeMarkSvg` / `NodeSwatch`, not coloured dots.
- **Inheritance boundary:** Full-Graph-only features (views and stories, lab rail, filters and quick filters, hulls,
  Fourier arcs, raw piles, magnet hover, semantic zoom (`style.semanticRadius`, called by GraphCanvas only), the
  interactive legend, basket, node menu, Finder) stay in `features/graph/` and are never imported by other surfaces;
  other surfaces import `@/features/graph/encoding` plus the guard's `SHARED_OK` data modules (each with who may use
  it); `encoding/` imports itself and the guard's `ENCODING_DEPS` only. Circles drawn outside `encoding/` and
  `typeColor` uses are pinned per file with a reason.
- **A new graph surface** registers in the guard's `SURFACES` with the file that renders its legend.

### Consistency across screens
1. **The same view everywhere.** A mini-graph and the full graph use the same marks, legend and colouring; moving
   between screens never changes what a colour or shape means. "Open in Full Graph" shows exactly the pages the
   card drew, in the same colouring.
2. **One central colour scheme**: status (ok / warn / fail) and every ordered ramp come from `src/theme/palette.ts`;
   no view defines its own.

### Labels
3. **Budget**: about 12% of the canvas, roughly 20–40 labels at fit (Bobák 2024).
4. **Chosen over the whole graph, not what is on screen**, so panning never changes the set (pan churn fell from
   71–174 to 5–18 label changes/s in the Label Lab; Been 2006).
5. **Ranked by degree of interest normalised per type, never raw degree** (imports skew degree: a large blog
   series has 1,401 links; Furnas; van Ham & Perer).
6. **Size follows importance rank** (top 5% / next 20% / rest), so being shown and being big mean the same thing;
   label size grows with √zoom and never drops below 11 px (Töpfer).
7. **Display names, not slugs**; drop what the mark already says (no leading "?" on a question).
8. **Never cut a word; no "…" when there is room.** Long-titled types (questions) show their glyph at rest and the
   full title on hover or click. A label that can't sit beside its node moves out with a leader line in the node's
   own colour.
9. **Hover**: a soft glow in the page's own colour and its full title, no solid pills. A click labels at most ~6
   strongest neighbours, chosen by stable edge weight.

### Colour meaning (no Stroop conflicts)
10. **Shape is the type, colour is the view.** Type is carried by the mark in a sticky key; colour answers the
    current view's question in its own key. Colouring by type in a view that already shows type by shape is a
    conflict, so that view colours by area instead (`effectiveColorBy`).
11. **A colour never contradicts its learned meaning**: red/amber only for problems; people, "No area" and edges
    each get a colour no other meaning uses (people a deep ink, "No area" a ring, edges a light grey).
12. **Categories**: ≤ 12 area hues assigned by size, the rest "Other areas" in grey; "Other" and "No area" always
    sort last. **Ordered measures**: one lightness ramp with a stepped bar legend, never unordered hues.
13. **Colour-by offers only colourings that answer a real question**; remove ones that change nothing.

### Marks
14. **One mark per type, the same at every zoom**: source = dot (glyph from ~7 px radius or on hover: page = paper,
    sparkle = AI chat, envelope = mail, play = lecture, book = part), question = ring with "?", idea = ring with dot,
    topic = ring with lines, collection = double ring, person = initials. Hollow marks drawn ~15% larger.
15. **Size means importance per layer**: an idea is never smaller than a median paper, a person never smaller than
    a median idea; node screen size grows with √zoom (semantic zoom).
    A link's weight follows the zoom too (`edgeWeight.ts`): a quiet texture at the whole-graph fit, a drawn line up
    close; never one fixed hairline. A colour tuned for paper is not reused on graphite: support and people have a
    value per ground (`SUPPORT_COLORS_DARK`, `PERSON_INK_DARK`), and every key that shows them follows the theme.

### Legend and filters
16. **The legend lists every encoding on screen**: "Concepts: … | Sources: …" (collections folded into sources),
    wrapping rather than cutting, with counts that say what they count.
17. **The legend is a filter**: a group toggles its layer, a chip its type, hover spotlights with the same
    hysteresis as node hover; hidden rows stay listed.
18. **Quick filters are filters, not insights** (Recent, Connected); every active filter shows a × and a "Clear"
    appears while any is on.

### Layout and interaction
19. **A drawn page moves only when the user moves it.** The first layout runs off screen (`warmupTicks` to
    `d3AlphaMin`) and the first fit is instant. Clicking, selecting, hovering and filtering never move a drawn
    page: the force data is rebuilt only when the drawn set really changes (compared by members, never by Set
    identity), and pages that stay are held (fx/fy) while newcomers are placed off screen. A drag moves the
    dragged page only (no alphaTarget warm-up). Only explicit layout commands (spread, a layout or force change)
    animate; under `prefers-reduced-motion` they settle at once. `[auto]` `tests/e2e/graph-still.test.mjs`
    (first frame, click, Cmd+click, select-then-drag; positions via `window.__kbGraph`).
20. **Topics anchored on a ring**; hulls truly round (Minkowski sum) and shown only when colour doesn't already
    say the same thing.
21. **Hover dims lightly or not at all; only a selection dims the rest.** Hover commits on intent (dwell ~150 ms,
    fade 180 ms in / 100 ms out) with hysteresis against flicker.
22. **Mouse**: left-drag pans, wheel zooms at the cursor, right-click opens the node menu, right-click on empty
    space clears the selection, double-click opens the side reader.
23. **Default views are sparse**: concepts first, sources on demand.
24. **Embedded mini-graphs never capture page scroll** and a tiny sample never blows up to fill its card.
25. **Engine facts**: force-graph radius = √nodeVal; size the canvas after layout; fit to the dense core; never
    `setPointerCapture` or put pointer-taking overlays over the canvas; cursors as blob URLs.

## Porting checklist

The app is served under `/app` (vite `base`, router `basepath`; `python -m kb_distillery.server` and `pixi run web-dev` both work). The groundwork is shared, so a screen port adds **only files inside its own folder** and never edits a shared file.

1. Read the legacy page, its `*_data.py` and its `/api/*` response. Types come from the generated `src/api/schema.d.ts` (`pixi run api-schema`; short names in `src/api/types.ts`). Never hand-write a response shape.
2. Data: call `useApiQuery(key, (ds) => ds.<method>())` (or `useDataSource()` + `useQuery`). `DataSource` already has one method per endpoint group (pages, search, path, graph, corpus, raw, scopes, pipeline, chat incl. `chatStream`, ops, health). A missing endpoint is a backend PR first, then one line each in `datasource.ts`, `http.ts`, `embedded.ts`.
3. Screen: replace `src/features/<id>/index.tsx` (`id` = chat, pages, graph, scopes, pipeline, ...). Default export = the screen component; add `export const ported = true;`. The registry picks the folder up by convention (`import.meta.glob`), so nav, palette and router need no edit. Put the screen's other files next to `index.tsx`.
4. URL state: the typed search params for the id are in `src/routes/search.ts` (`SearchById`); read them with `useSearch({ strict: false }) as SearchById["<id>"]`. If you need another param, add it there in the same PR; nothing else shared changes.
5. Cross-screen state (selected slugs, open scope draft) is `useKb()` from `src/lib/store.ts`; do not add a second store for it.
6. Reuse the shared pieces: `<Markdown>` (`src/components/Markdown.tsx`, GFM + KaTeX + `[Title](slug.md)` page links (and the `[[slug]]` wikilinks of My notes) to `/pages/<slug>`, `resolveSlug` prop), `Loading` / `Empty` / `ErrorState` / `ErrorBoundary` (`src/components/states.tsx`), `src/theme/palette.ts`, tokens. List the duplicates you removed.
7. Tests next to the screen: render with `mockDataSource({...})` from `src/test/datasource.ts` (loading, error, empty, data) plus unit tests for pure logic.
8. `pixi run web-check` (never commit `src/kb_distillery/_webapp` — it is gitignored build output; restarting `kb_distillery.server` rebuilds it), then check `/app/<path>` in a browser (hard reload, light and dark, 390px without horizontal scroll, no console errors) against `python -m kb_distillery.server --port <spare>`.
9. Delete the legacy page and its static files in the same PR.

## Output

Changes under `web/` (sources only — `src/kb_distillery/_webapp` is build output and never committed); no vault changes.
