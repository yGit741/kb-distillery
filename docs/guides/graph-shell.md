# The graph shell

The graph screen has a calm layout. The app bar folds away above it, and there is no toolbar. One search line sits at the top, small round controls sit in the corners, and the graph fills the rest. Everything the old bars offered is still there, reached through the line. This guide says where each option went and what you can write in the line.

The chevron at the top edge brings the app bar back; the bar keeps the one theme switch on every screen.

## What is on the screen

| Place | What it is |
|---|---|
| Top centre | The search line. Click it, press Cmd-K (Ctrl-K elsewhere), or press `/` or Space while nothing is focused. The panel under it shows recent steps and pinned views at rest, pages while you type, commands after a slash. |
| Top left | The pin. It opens a loop of cards: the graph's own views (Concepts, Sources, Citations when the graph has cites links), then your pinned views. Pin the graph as it looks now with `/pin` in the line. |
| Top right | The brain: a line that writes a thought, with your newest notes under it. |
| Bottom left | The spark: a line that starts a chat, with your newest chats above it. |
| Right edge | The colour legend: dots that open into names. Pressing a name hides that colour; pressing its dot shows that colour alone (press it again for all of them). |
| Bottom centre | The page types: one mark per type. Hover to light a type up, click to hide or show it, press the bar to read the names. A hidden type's name is struck through. |
| Bottom right | The arrangement switch: the web, or the pages laid out as islands, shelves, a timeline, a wheel or an orbit (see below). |

A first visit offers a short tour of these. Replay it from the Tours menu while the graph is open, or open `/graph?tour=graph-shell`.

Pinned views, Think and Agent need the local app. A published snapshot has the search line, the colour legend, the page types and the arrangement switch only.

## Arranging a dense graph

A web of several hundred pages is hard to read. The switch at the bottom right (also `Arrange` in `/layout`) puts every drawn page in a computed place instead; the links, colours, filters and every click stay as they are, and the pages glide when you choose.

| Key | Arrangement | What it shows |
|---|---|---|
| `1` | Web | The force layout: pages pulled together by their links. |
| `2` | Islands | One island per theme, the largest in the middle, each theme's most linked pages at its centre. |
| `3` | Hubs | One disc per hub: the most linked pages, each with the pages that gather round it, whatever their theme. The disc is named after its hub, which sits in its middle with a ring; pages no hub reaches share a last disc. |
| `4` | Shelves | One row per theme, one block per page type, so the same type starts at the same place on every row. |
| `5` | Timeline | Time from left to right, one lane per theme. Offered when the sources carry dates; pages without a date wait in a block at the left. |
| `6` | Spiral | Every dated page on one thread, in the order it was read, winding out clockwise from the top; the years are written along the thread. Offered when the sources carry dates; pages without a date fill the middle. |
| `7` | Wheel | One slice per theme, one ring per page type. |
| `8` | Orbit | One page in the middle (the selected one, else the most linked), its links on the first ring, their links on the second. |

The number keys choose an arrangement when you are not typing; `/arrange` lists them as commands.

The meaning map, the Citations view and several open knowledge bases place the pages themselves; a chosen arrangement rests there and returns when you leave.

Under the arrangements the same list has what else the graph does as it stands; each is a command too (`/surprise`, `/watch`, `/save a picture`).

| Action | What it does |
|---|---|
| Surprise me | Picks a page at random among those with at least three drawn links, selects it and puts it in the middle (Orbit). A second press picks another. |
| Watch it grow | Replays the library in the arrangement on screen: the pages appear in the order they were read, in 6 to 16 seconds, with a bar that says the month and how many pages are on screen. Pause, play again, or close it (Escape). A filter changed while it runs keeps the replay where it is. Offered when the sources carry dates; pages without a date arrive together at the end. With reduced motion the pages arrive in ten steps. |
| Save a picture | Downloads a PNG of the graph as it is drawn (`graph-<arrangement>-<date>.png`): no buttons or search line, the theme colours' legend at the right and a caption with the arrangement and the page count. |
| Copy a link | See below. |

When pages are selected, the bar under them offers `Zoom` (frame the selection with its neighbours) and, if some linked pages are not drawn, `Show N hidden`. `Details` opens at the left edge, clear of the legend and of the page it describes.

**Icon sets and looks.** System, Variants has two choices for the graph, kept per browser: `graph-marks` (rings, pictograms, shapes, badges) and `graph-look` (flat, outlined, glow), beside the colour sets of `area-colours`.

**A link that carries the look.** `Copy a link` in the arrangement list copies the address of the graph with a `look` parameter, for example `/graph?look=islands.pictograms.glow.dark`: the arrangement, icon set, look, colour set and theme, in any order, any of them left out. Whoever opens the link sees the graph that way; the parameter is applied once and then leaves the address, so their own later choices are kept.

## Where the old options went

Open the line, type `/`, then a word of the name to filter the list. The sections are View, Panels, Knowledge bases and Go to.

| Before | Now |
|---|---|
| Toolbar: Labels and views | `/labels and views` opens the left rail (view, labels, colour, size). |
| Toolbar: Filters | `/filters` |
| Toolbar: Layout and sync | `/layout` (force, live sync, reheat, refresh). |
| Toolbar: Shortcuts | `/shortcuts` |
| Toolbar: tools (Ask, selection tools, scope draft, raw files, graph query, citation genealogy) | One command each under Panels, with the same name and key as before. |
| Relations sheet (relation proposals) | `/relation proposals` opens the sheet over the live graph. |
| Scopes sheet | `/scopes` opens the sheet over the live graph. |
| Zoom in, Zoom out, Fit to view | `/zoom in`, `/zoom out`, `/fit`. The keys `+`, `-` and `F` and the mouse wheel still work. |
| Reheat layout | `/reheat` |
| Refresh now | `/refresh` |
| Views bar (named stories) | The View list in the labels and views rail. Your own named views are the pins at top left. |
| Colour by | The colour legend at the right edge shows the current choice. Change it in the labels and views rail, or write `colour by ...` in the line (see below). |
| Knowledge base picker | The database icon at the left of the line opens the list: `Show <name> only` for each knowledge base (needs the `kb-view` flag). |
| Other screens | `/` then a screen name; the System tabs are listed as `System: ...`. |
| Back to Home (when the graph was opened from Home) | `/home`, or the browser's Back button. |

## What you can write in the line

| You type | You get |
|---|---|
| Part of a page name | Matching pages. Enter centres the graph on one (bringing it in if a filter hides it); Shift-Enter reads it in the side reader. |
| `/` and a word | A command list, filtered as you type. |
| A sentence that is not a command | **Ask the agent** sends it to the chat. |
| A style clause or a Cypher query | **Shape the graph**: see the next section. |

## Shaping the graph in words

A `>` sentence is read by rules first, with no model call. Only text the rules cannot read goes to the model, through `POST /api/graph/layers`, which answers layers instead of Cypher; it runs on the subscription by default, falls back once to the API when the subscription fails, and says which backend answered and the cost when the API did (see Billing in the [HTTP API](../reference/http-api.md)). The rest of this section is the older Cypher route.

Free text becomes a view in two parts: a Cypher selection (which nodes) and a style (how they are drawn). `POST /api/graph/shape` does the work; its request and response are in the [HTTP API](../reference/http-api.md).

Text that starts with `MATCH (` is raw Cypher and runs as written, with no model call. A line that holds only style clauses keeps the current nodes and changes how they are drawn, also with no model call. Anything else goes through the shared LLM tool once, so it is billed on the backend you configured (`$KB_LLM_BACKEND`, default subscription).

Style clauses are separated by `;` or a new line. A later clause of the same kind replaces an earlier one, except `hide`, which accumulates.

| Clause | Takes | Example |
|---|---|---|
| `group by` | a node property (`type`, `layer`, `depth`, `maturity`, `areas`, `year`, `title`, `slug`, `path`), `label` or `edge-kind` | `group by layer` |
| `colour by` (or `color by`) | a node property, `label` or `degree` | `colour by degree` |
| `size by` | `degree` or a node property | `size by degree` |
| `layout` | `force`, `radial`, `grid` or `timeline` | `layout timeline` |
| `hide` | a node label, or an edge kind in capitals; repeatable or comma separated | `hide Paper`, `hide MENTIONS` |
| `label` | the node property shown as the node's text | `label title` |

`hide label Open Problem` and `hide edge MENTIONS` say which kind of name you mean when the spelling could be either.

Examples:

```text
group by type; colour by degree
layout radial; hide MENTIONS
MATCH (p:Paper) RETURN p LIMIT 50
```

A request the text cannot become gets a plain message that names the clause that failed and lists the grammar.
