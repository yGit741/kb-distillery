/** All texts of the search line in one place (flag graph-intent), so the wording is edited here and nowhere else. */
export type LineMode = "search" | "view" | "command";

export const LINE_COPY = {
  placeholder: "Explore Your Knowledge",
  /** Page names inside a `>` line (flag graph-algos): pages the name being typed may be, Tab puts one in. */
  names: { heading: "Pages", hint: "Tab puts it in" },
  /** View lines a plain line's words suggest (flag graph-intent): a row previews its line, Enter applies it. */
  viewSuggest: { heading: "View", whole: "Change the view:" },
  /** Lines to try, shown on an empty line; a row fills the line, Enter runs it. `{hub}` is the best-linked concept. */
  examples: {
    heading: "Try",
    lines: [
      { line: "> only orphans", hint: "pages with no links" },
      { line: "> exclude all orphans", hint: "hide pages with no links" },
      { line: "> papers with more than 5 links", hint: "filter by links" },
      { line: "> only pages within 2 hops of {hub}", hint: "a neighbourhood" },
      { line: "> colour by maturity", hint: "style" },
      { line: "> size by links", hint: "style" },
      { line: "show me the papers with lots of links and hide the people", hint: "free text, read by the model", shape: true },
      /** Flag graph-algos. */
      { line: "> communities", hint: "colour each group of closely linked pages", algos: true },
      { line: "> top 10 by betweenness", hint: "the pages that bridge the most", algos: true },
      { line: "> near {hub}", hint: "a page and its neighbours", algos: true },
    ],
  },
  /** The key caps at the line's right end while it has the focus and nothing is typed yet. */
  keys: [
    { key: ">", label: "change the view" },
    { key: "/", label: "commands" },
  ],
  /** One quiet line per mode, shown the first time that mode is used. */
  hints: {
    search: "Type to search pages, or ask a question.",
    view: "Describe how the graph should look: > replaces the view, >+ adds to it, >- removes from it.",
    command: "Type a command name. Press Enter to run the highlighted one.",
  } satisfies Record<LineMode, string>,
  closestHeading: "Closest options",
  /** Flag line-routing: Enter on a plain line reads it by itself; these say which way it went, so the prefixes are learnt. */
  route: {
    reading: "Reading your line…",
    view: (text: string) => `Read as a view change: ${text}. A line that starts with > goes there directly.`,
    ask: "Read as a question, so it went to the chat.",
    command: (label: string) => `Read as a command: ${label}. A line that starts with / lists the commands.`,
    search: (title: string) => `Read as a page search: ${title}.`,
    nothing: (text: string) => `Read as a page search, but nothing matches '${text}'.`,
  },
  /** The last row under the closest options; `text` is what was typed after the slash. */
  searchInstead: (text: string) => `Search for '${text}' instead`,
  viewRow: "Change the view:",
  subject: { concepts: "Showing concepts and the links between them.", sources: "Showing sources beside the concepts they feed.", health: "Showing how well sources back each concept." },
  subjectAlready: { concepts: "The graph already shows concepts.", sources: "The graph already shows sources.", health: "The graph already shows health." },
  /** Shown in place of the `>` mode on a shared site, where the view cannot be changed by writing. */
  sentenceUnavailable: "Changing the view is not available here",
  /** The placeholder of the line on a shared site: no `>` segment. */
  placeholderShare: "Explore Your Knowledge",
  /** A shared site cannot change the view by writing, so only the commands key is offered. */
  keysShare: [{ key: "/", label: "commands" }],
  viewEmpty: "Describe the view you want after >, for example colour by area.",
  /** A `>` sentence the rules could not read goes to the model; this says so while it works. */
  asking: "Not a sentence I can read by rules, so I am asking a model.",
  /** Which backend read the sentence; the cost is said when the API answered (the subscription is not charged per call). */
  interpretedBy: (backend: string, usd: number, fromBackend?: string | null) =>
    `Interpreted by ${backend}${backend === "api" ? `, about $${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}` : ""}${fromBackend ? ` (${fromBackend} did not answer)` : ""}.`,
  /** Search result groups, in their fixed order (flag graph-intent). */
  groups: {
    pages: "Pages",
    think: "Think notes",
    sets: "Sets",
    views: "Views",
    commands: "Commands",
    related: "Related by meaning",
    ask: "Actions",
  },
  /** Tier 2 (server full text): the sections under the title groups, in order. */
  textGroups: { page: "Pages: full text", think: "Think notes: full text", chat: "Chats", raw: "Raw files" } as Record<"page" | "think" | "chat" | "raw", string>,
  /** "31 pages mention x": `n` pages whose title, alias or tags contain the words. */
  setRow: (n: number) => `${n} pages mention`,
  /** The small mark on a row that was also a hit in a lower group, by the group it was also found in. */
  alsoMark: { title: "title", text: "text", related: "meaning" } as Record<string, string>,
  alsoTitle: { title: "Also a title match", text: "Also found in the text", related: "Also related by meaning" } as Record<string, string>,
  rowActions: "Actions",
  /** The action menu on a result, a set, the focus or the view. */
  actions: {
    focus: { label: "Focus", hint: "Enter" },
    show: { label: "Show only", hint: "this page" },
    read: { label: "Read", hint: "beside the graph" },
    expand: { label: "Expand", hint: "add its neighbours" },
    favorite: { label: "Favorite", unlabel: "Unfavorite", hint: "keep it close" },
    chat: { label: "Chat", hint: "ask about it" },
    think: { label: "Think", hint: "quick note" },
    export: { label: "Export", hint: "OKF bundle", why: "Needs the graph intent line" },
    highlight: { label: "Highlight", hint: "Enter" },
    readSet: { label: "Read", hint: "one after another" },
    showSet: { label: "Show only", hint: "these pages" },
    addToView: { label: "Add to view", hint: "on top" },
    color: { label: "Color", hint: "by type" },
    chatSet: { label: "Chat about these", hint: "ask about them" },
  },
  /** The `/favorites` list and the places that show favorites. */
  favorites: {
    empty: "No favorites yet. Mark one from a page's menu.",
    heading: "Favorites",
    mark: "Favorite",
    toggle: (on: boolean) => (on ? "Remove from favorites" : "Add to favorites"),
  },
  /** The lock beside the star: a page's protection (meta/protect.json). */
  protect: {
    toggle: (level: "none" | "structure" | "content") =>
      level === "none" ? "Not protected: click to protect its structure" : level === "structure" ? "Structure protected: merging, splitting, renaming or deleting it needs your accept. Click to protect every change" : "Content protected: every change needs your accept. Click to lift the protection",
    mark: (level: "structure" | "content") => (level === "structure" ? "Structure protected" : "Content protected"),
  },
  /** The reader's stepper over a set of pages. */
  reader: { of: (i: number, n: number) => `${i} of ${n}`, prev: "Previous page", next: "Next page", nav: "Pages in this set" },
  /** A layer made by Expand. */
  neighborsOf: (title: string) => `neighbors of ${title}`,
  /** `/views`: recent and pinned views, the kit's ready views, then the gallery. */
  views: {
    command: { label: "Views", hint: "recent, pinned and ready" },
    recent: "Recent",
    pinned: "Pinned",
    ready: "Ready views",
    gallery: "Open gallery\u2026",
    galleryHint: "all views",
    allViews: "All views\u2026",
    cannotRun: "Cannot run on this kb",
    cannotRunSay: (name: string) => `${name} cannot run on this kb.`,
    applied: (name: string) => `Applied ${name}.`,
    added: (name: string) => `Added ${name} to the view.`,
  },
  /** The view gallery: a window of every view, with its filter, cards and anchored-view field. */
  gallery: {
    title: "Views",
    command: { label: "View gallery", hint: "all views" },
    filterLabel: "Filter views",
    filterPlaceholder: "Filter by name or description",
    ready: "Ready views",
    pinned: "Pinned",
    recent: "Recent",
    empty: "No view matches.",
    close: "Close",
    apply: "Apply",
    add: "Add",
    pin: "Pin",
    cannotRun: "Cannot run on this kb.",
    usesFocus: (title: string) => `Uses ${title}`,
    nameLabel: (view: string) => `Page for ${view}`,
    namePlaceholder: "Name a page, then Enter",
    noPage: (name: string) => `No page matches ${name}.`,
    didYouMean: "Did you mean",
    pinned1: (name: string) => `Pinned ${name}.`,
    pinFailed: "Could not pin this view.",
  },
  favoritesCommand: { label: "Favorites", hint: "the pages you marked" },
  /** Favorite Focus: the favorites and the fewest pages that join them. */
  favoriteFocus: { label: "Favorite Focus", hint: "your favorites and the pages that join them" },
  /** Flag graph-corners: pin the view on screen (the pinned corner holds only what was pinned). */
  pinCommand: { label: "Pin this view", hint: "keep it in the pinned corner" },
  exportNone: "Could not read those pages to export.",
  exportFailed: "Could not copy to the clipboard.",
  exported: (n: number) => `Copied ${n} ${n === 1 ? "page" : "pages"} as an OKF bundle.`,
  /** A `>` sentence the rules could not read goes to the older shape path; this says so. */
  sentenceFallback: "Not a sentence I can read here yet, so I asked the graph to shape it.",
  /** The quiet row under the input while a sentence is previewed (flag graph-intent). */
  preview: {
    count: (n: number) => (n === 1 ? "1 node" : `${n} nodes`),
    hint: "Enter applies · Esc cancels · Tab edits",
    /** Some of the pages the sentence keeps are not drawn now (a type the current view hides): applying draws them. */
    offScreen: (n: number, total: number) => (n === total ? "none drawn now" : `${n} not drawn now`),
    /** Flag graph-algos: a shortest path runs through pages the view hides; the preview brings them in, faded. */
    via: (titles: string[], type: string | null) => {
      const one = type ? type.replace(/-/g, " ") : "hidden page";
      const noun = titles.length === 1 ? one : one === "person" ? "people" : `${one}s`;
      const named = titles.slice(0, 2).join(", ") + (titles.length > 2 ? ` and ${titles.length - 2} more` : "");
      return `goes through ${titles.length} ${noun}: ${named}`;
    },
    /** Flag graph-algos: the "Read as" row, labelled by who read the line. */
    readAs: "Read as",
    readByModel: "Model read as",
    readAsWaiting: "Enter shows the query this line becomes.",
    more: (n: number) => `${n} more in the edit field`,
    /** A written line names a page that is not there, or could be several. */
    noPage: (name: string) => `No page is called "${name}".`,
    whichPage: (name: string, options: string[]) => `"${name}" could be ${options.slice(0, 3).join(", ")}: write the full title.`,
    edit: "Edit the resolved sentence",
    editLabel: "Resolved sentence",
    editHint: "One line per layer. Enter applies exactly what is written.",
    parseError: (line: number, reason: string) => `Line ${line}: ${reason}`,
  },
  /** The search line as an overlay on the other screens. */
  overlay: {
    label: "Search",
    openGraph: "Open the graph",
    openGraphHint: "the graph screen",
    handOff: "Change the view on the graph:",
    handOffHint: "opens the graph",
    empty: "Type to search pages, / for commands.",
    emptyShare: "Type to search pages.",
  },
  /** Meaning search (flags graph-intent and semantic-search). */
  meaningOff: "meaning search is off",
  focusOneFirst: "Focus one node first",
  /** The last row of the panel: opens the chat with the focus and the shown pages as context. */
  askRow: "Ask about",
  askHint: "opens the chat",
  /** Lines of the chat draft that carry the context. */
  chatContext: {
    focus: "Focus",
    shown: (n: number) => `Shown in the graph (${n})`,
    more: (n: number) => `and ${n} more`,
  },
  didYouMean: (name: string) => `Did you mean "${name}"?`,
  noSuchPage: (name: string) => `No page is called "${name}".`,
  explainers: {
    replace: "> replaces the current view",
    stack: ">+ adds to the current view",
    remove: ">- removes from the current view",
  },
} as const;
