import type { ArtifactGraph } from "./artifacts";
import type * as T from "./types";

/** Everything a screen may ask for. Screens depend on this interface only, never on fetch or globals. */
export interface DataSource {
  readonly kind: "http" | "embedded";

  // lifecycle, share, health, ops
  getLifecycle(): Promise<T.LifecycleSnapshot>;
  getShareStatus(): Promise<T.ShareStatus>;
  getHealth(): Promise<T.HealthSnapshot>;
  /** Knowledge health: anomaly groups over the wiki graph, computed per request. */
  getKnowledgeHealth(opts?: { minJaccard?: number; limit?: number }): Promise<T.KnowledgeHealth>;
  /** Embedding health (store vs cards), near-duplicates, clusters by meaning and the 2D map points. */
  getEmbedding(): Promise<T.EmbeddingReport>;
  /** Random page pairs whose cosine is in [lo, hi); `seed` picks which ones. */
  getEmbeddingPairs(lo: number, hi: number, seed?: number): Promise<T.EmbeddingPairs>;
  /** Local app only: start an LLM run that names the components and clusters (backend: subscription | api | batch). */
  nameEmbedding(backend?: string): Promise<T.EmbeddingReport>;
  /** The knowledge base this app serves (kb.toml, folder, git, types) and the ones the explorer can load. */
  getKb(): Promise<T.KbInfo>;
  listKbs(): Promise<T.KbList>;
  /** Local app only: the graph size (concepts, sources, concept-to-concept edges) of each knowledge base it can show. */
  getKbStats(): Promise<T.KbGraphSizes>;
  /** Local app only: star (or unstar) a knowledge base of the bases dir; answers with the fresh list. */
  starKb(id: string, starred: boolean): Promise<T.KbList>;
  /** Local app only: dry run of importing an OKF bundle (.zip upload or git URL) as a new knowledge base. */
  previewKbImport(req: T.KbImportRequest): Promise<T.KbImportPreview>;
  /** Local app only: import it. */
  importKb(req: T.KbImportRequest): Promise<T.KbImportResult>;
  /** Local app only: the knowledge library (a folder of OKF bundles) and what a scan of it finds. */
  getKbLibrary(): Promise<T.KbLibrary>;
  /** Local app only: set the library folder (null clears it); answers with a fresh scan. 422 when it is not a folder. */
  setKbLibrary(path: string | null): Promise<T.KbLibrary>;
  /** Local app only: the deployed site's upload inbox (pending, imported, failed) as the server reads it. */
  getKbInbox(): Promise<T.KbInbox>;
  /** Local app only: import every pending upload as a new knowledge base and report back to the site. */
  pullKbInbox(): Promise<T.KbInboxPull>;
  /** Local app only: store files in the kb inbox (no LLM); one result per file. */
  addInboxFiles(files: File[]): Promise<T.InboxAddResult>;
  /** Local app only: copy the supported files of a local folder into the inbox. */
  linkInboxFolder(path: string): Promise<T.LinkFolderResult>;
  /** Local app only (flag drafts.capture): the draft space, a holding area outside every knowledge base. */
  listDrafts(): Promise<T.DraftList>;
  createDraft(title: string): Promise<T.Draft>;
  getDraft(id: string): Promise<T.Draft>;
  discardDraft(id: string): Promise<T.DraftList>;
  /** Files are stored as they are; an address gives a video's transcript and links, or a page. No LLM. */
  addDraftFiles(id: string, files: File[]): Promise<T.DraftFilesResult>;
  addDraftUrl(id: string, url: string): Promise<T.Draft>;
  removeDraftItem(id: string, item: string): Promise<T.Draft>;
  /** Tick exactly `picked` (urls) on one item, then fetch the ticked ones into the draft, one level deep. */
  setDraftLinks(id: string, item: string, picked: string[]): Promise<T.Draft>;
  fetchDraftLinks(id: string, item: string): Promise<T.Draft>;
  /** Hand the draft's files to one knowledge base's inbox (one knowledge step there). */
  promoteDraft(id: string, kb: string, items?: string[]): Promise<T.DraftPromoteResult>;
  /** Flag drafts.preview: one ingest job per item in the active knowledge base (backend: "" = the server default). */
  previewDraft(id: string, opts: { tier: string; backend: string; items?: string[] }): Promise<T.DraftPreviewResult>;
  getOps(refresh?: boolean): Promise<T.OpsSnapshot>;

  // graph
  /** `kbs`: other knowledge bases to show (read-only); several share one canvas with ids `<kb>:<slug>`. */
  getGraph(opts?: { raw?: boolean; kbs?: readonly string[] }): Promise<T.GraphSnapshot>;
  /** Vault nodes: layer, type, depth, status, areas. */
  getGraphNodes(): Promise<T.GraphNode[]>;
  getCitations(): Promise<T.CitationGraph>;
  /** The artifact layer (a builder's artifacts/graph.json plus which page cites which fact); null: the KB has none. */
  getArtifacts(opts?: { kb?: string }): Promise<ArtifactGraph | null>;
  /** Read-only graph queries (local app only): the named ones, a Cypher query (supported subset), a named one. */
  listGraphQueries(): Promise<T.NamedQuery[]>;
  runCypher(query: string): Promise<T.QueryTable>;
  runGraphQuery(name: string, params: Record<string, string>): Promise<T.QueryTable>;
  /** Free text (or Cypher, or a style clause list) to a graph view: the pages as rows plus the style (local app only). */
  shapeGraph(text: string): Promise<T.ShapeResult>;
  /**
   * A `>` sentence the rules parser could not read, as layer objects through the LLM (local app only). `backend` and
   * `fallback` default to the server's choice (subscription, then api when it fails); the answer says which one replied.
   */
  layersFromText(text: string, op: "replace" | "stack" | "remove", opts?: { backend?: "subscription" | "api" | "batch"; fallback?: "subscription" | "api" | "batch" | "none" }): Promise<T.LayersResult>;
  /**
   * A plain line of the search line that the browser's rules could not place, read by the LLM (local app only): a page
   * search, a view change, a command (one of `commands`) or a question. Never fails for the model's sake: a failure
   * answers `search` with a `reason`.
   */
  routeLine(text: string, commands: readonly { id: string; label: string }[], opts?: { signal?: AbortSignal }): Promise<T.LineRoute>;
  /** LLM relation proposals in a confidence range 0..1 (local app only), best first, with a 10-bucket histogram. */
  getRelationProposals(opts: { min: number; max: number; kind?: string }): Promise<T.RelationProposals>;

  // agent proposals (flag ui.proposals): the owner reviews an agent change hunk by hunk
  listProposals(status?: string): Promise<T.ProposalSummary[]>;
  /** The review inbox: `status` open (open + stale) | applied | undone | all, `group` page | class | time fills `groups`. */
  getProposalInbox(opts?: { status?: string; group?: string }): Promise<T.ProposalList>;
  /** Recompute the hunks against the pages as they are now; hunks whose text vanished come back as `dropped`. */
  rebaseProposal(id: string): Promise<T.RebaseResult>;
  /** Applied and undone proposals, newest first (auto-applied ones included), each with `undoable` and `blocked_by`. */
  getProposalFeed(): Promise<T.ProposalFeed>;
  undoProposal(id: string): Promise<T.Proposal>;
  getProposal(id: string): Promise<T.Proposal>;
  getProposalRender(id: string): Promise<T.ProposalRender>;
  /** Accept, reject or correct one hunk; answers the whole proposal as it now is. */
  decideProposal(id: string, d: { hunk_id: string; decision: T.Decision; comment?: string }): Promise<T.Proposal>;
  applyProposal(id: string): Promise<T.ApplyResult>;
  rejectProposal(id: string, reason?: string): Promise<T.Proposal>;
  /** Restructure producers (ui.restructure): each makes a proposal, nothing is written until review. */
  getRestructureBlocks(slug: string): Promise<T.RestructureBlocks>;
  getMergePreview(slugs: string[], survivor: string): Promise<T.MergePreview>;
  restructureMerge(body: { slugs: string[]; survivor: string; title?: string }): Promise<T.RestructureResult>;
  restructureSplit(body: { slug: string; cuts: number[]; titles: string[] }): Promise<T.RestructureResult>;
  restructureExtract(body: { slug: string; from_at: number; to_at: number; title: string }): Promise<T.RestructureResult>;

  // page history (flag ui.page-history): git versions of one page, a compare, and restore as a proposal
  getPageHistory(slug: string): Promise<T.PageHistory>;
  /** Hunks turning version `from` into `to` (a sha, or "working"), the shape the proposal diff renders. */
  comparePage(slug: string, from: string, to?: string): Promise<T.PageCompare>;
  /** Creates a restore proposal (the page is not written); `blocks` are compare hunk ids, absent = the whole version. */
  restorePage(slug: string, body: { sha: string; blocks?: string[]; to?: string }): Promise<T.RestoreResult>;

  // pinned views (meta/views.json) and the recent steps of the graph search panel (local, never committed)
  listViews(): Promise<T.ViewList>;
  /** The ready views the kb's kit ships: each layer is a line of the graph's query language, parsed by the frontend. */
  listReadyViews(): Promise<T.ReadyViewList>;
  listRecent(): Promise<T.RecentList>;
  addRecent(text: string, spec?: Record<string, unknown>): Promise<T.RecentList>;

  // pages
  listPages(opts?: { kb?: string }): Promise<T.PageIndex>;
  /** `kb`: read the page from another knowledge base (the result is `read_only`). */
  getPage(slug: string, opts?: { kb?: string }): Promise<T.PageDetail>;
  /** The raw files, source pages and URLs behind a page (local app and private site; the public snapshot has none). */
  getPageSources(slug: string, opts?: { kb?: string }): Promise<T.PageSources>;
  /** Chat on a page: the reply plus the proposal its edits became (never a direct write). */
  postPageChat(slug: string, body: T.PageChatRequest): Promise<T.PageChatReply>;
  getPageChat(slug: string): Promise<T.PageChatThread>;
  /** Flags on a page: spans the owner marked inaccurate (a local-app feature). */
  listPageFlags(slug: string): Promise<T.PageFlagList>;
  addPageFlag(slug: string, body: T.PageFlagRequest): Promise<T.PageFlag>;
  deletePageFlag(slug: string, id: string): Promise<void>;
  /** One proposal that addresses every open flag; the flags are resolved by it. */
  fixPageFlags(slug: string): Promise<T.PageFlagFixReply>;
  /** Unsure-formula marks (`[!](mark:<sha12>/p0188/3)`, flag parsed-pdf): `ref` is the part after `mark:`. */
  getMark(ref: string): Promise<T.MarkDetail>;
  /** "Correct as is": the mark link leaves the page, the formula stays (one knowledge step). */
  resolveMark(ref: string, slug: string, expectedCurrent?: string): Promise<T.MarkStepResult>;
  /** "Fix me": the model's corrected formula; nothing is saved. */
  fixMark(ref: string, body: T.MarkFixRequest): Promise<T.MarkFixReply>;
  /** Approve a fix: the formula is replaced and the mark leaves the page (one knowledge step). */
  applyMark(ref: string, slug: string, replacement: string, expectedCurrent?: string): Promise<T.MarkStepResult>;
  /** Pages for the @mention picker. */
  searchMentions(q: string): Promise<T.MentionHit[]>;
  /** The page file as stored (frontmatter and body); the OKF export copies it. */
  getPageSource(slug: string): Promise<string>;
  search(q: string, limit?: number): Promise<T.SearchResult>;
  /** Tier 2 of the search line: full text over pages, think notes, chats and raw text (the embedded share has none). */
  searchText(q: string, opts?: { kinds?: readonly string[]; limit?: number; signal?: AbortSignal }): Promise<T.TextSearch>;
  /** Pages close in meaning to a phrase (`q`) or to a page (`slug`); rejects with 503 when semantic search is off (local app only). */
  searchSimilar(opts: { q?: string; slug?: string; k?: number }, signal?: AbortSignal): Promise<T.SimilarResult>;
  findPath(a: string, b: string): Promise<T.PathResult>;

  // pipeline, corpus, raw
  getPipeline(): Promise<T.PipelineSnapshot>;
  getCorpus(format?: string): Promise<T.CorpusTable>;
  getRawPreview(path: string): Promise<T.RawPreview>;
  /** One source's raw file as a Home card: live from `path` (local), baked per `slug` (share). */
  getRawCard(slug: string, path: string | null): Promise<T.RawCard>;
  /** Image URL of page 1 / the image itself, or null where only baked data URIs exist. */
  rawThumbUrl(path: string, width: number): string | null;
  /** The raw file itself (local only). */
  rawFileUrl(path: string): string | null;
  /** The stored transcript of a raw PDF as Markdown (`available` false when there is none; local app only). */
  getRawTranscript(path: string): Promise<T.RawTranscript>;
  /** A raw text file (a clipped post) as text (local app only). */
  getRawText(path: string): Promise<string>;
  digestRaw(path: string): Promise<T.DigestResult>;
  /** Digest jobs (local app only). A preview makes no model call; `backend` picks one of subscription | api | batch, else the billing defaults choose. */
  previewDigest(raws: string[], backend?: string): Promise<T.DigestPreview>;
  /** Ingest from the app (flag ui.ingest, local app only): a file or URL becomes one proposal; the job streams its steps as SSE. */
  startIngest(input: T.IngestInput): Promise<T.IngestStarted>;
  getIngestJob(id: string): Promise<T.IngestJob>;
  /** GET /api/ingest: the last 200 ingests, newest first, each with its proposal's status read now. */
  listIngest(): Promise<T.IngestListItem[]>;
  /** GET /api/ingest/{id}/events; the caller reads `response.body` as server-sent events (`job`, then `end`). */
  ingestEvents(id: string, signal?: AbortSignal): Promise<Response>;
  startDigestJob(raws: string[], backend?: string): Promise<T.DigestJob>;
  listDigestJobs(): Promise<T.DigestJobList>;
  cancelDigestJob(id: string): Promise<T.DigestJob>;
  /** A scrap-youtube bundle by its raw item `raw/videos/<dir>/video.md` (local only). */
  getVideo(path: string): Promise<T.VideoBundle>;

  // scopes
  listScopes(): Promise<T.ScopeList>;
  getScope(slug: string): Promise<T.ScopeDetail>;
  resolveScope(body: T.ScopeResolveRequest): Promise<T.ScopeResolved>;
  saveScope(body: T.ScopeSaveRequest): Promise<T.ScopeStep>;
  deleteScope(slug: string): Promise<T.ScopeStep>;
  duplicateScope(slug: string, body: T.ScopeDuplicateRequest): Promise<T.ScopeStep>;

  // chat (the answer itself streams as SSE: use chatStream)
  getChatStatus(): Promise<T.ChatStatus>;
  getChatSettings(): Promise<T.ChatSettings>;
  updateChatSettings(body: T.ChatSettingsUpdate): Promise<T.ChatStatus>;
  getChatPrompts(): Promise<T.PromptsResponse>;
  getChatKeys(): Promise<T.KeyList>;
  addChatKey(body: T.KeyAdd): Promise<T.ChatStatus>;
  removeChatKey(name: string): Promise<T.ChatStatus>;
  saveChat(body: T.SavedChat): Promise<T.SavedChatResult>;
  /** POST /api/chat/message: queue a message into the running agent turn (rejects with a 404 when none is live). */
  sendChatMessage(body: T.ChatMessageIn): Promise<T.ChatMessageResult>;
  /** POST /api/chat; the caller reads `response.body` as server-sent events. */
  /** POST /api/chat/answer: the reply to an `ask` event. */
  answerChat(body: T.ChatAnswer): Promise<T.ChatAnswerResult>;
  chatStream(body: T.ChatRequest, signal?: AbortSignal): Promise<Response>;

  // chat sessions (local app only; never in share builds)
  listSessions(): Promise<T.SessionList>;
  getSession(id: string): Promise<T.SessionDoc>;
  /** Create or replace the whole document. */
  putSession(id: string, body: T.SessionPutRequest): Promise<T.SessionDoc>;
  renameSession(id: string, title: string): Promise<T.SessionDoc>;
  deleteSession(id: string): Promise<T.SessionDeleted>;

  /** GET /api/chat/skills: the kb's whitelisted skills and which are on for `session` (agent mode only). */
  listChatSkills(session?: string): Promise<T.ChatSkillList>;
  /** PUT /api/chat/skills/{id}: the skills that are on for one session. */
  putChatSkills(id: string, body: T.ChatSkillsPut): Promise<T.ChatSkillList>;

  // think (local app only; never in share builds)
  listThink(): Promise<T.ThinkList>;
  getThinkNote(name: string): Promise<T.ThinkNote>;
  saveThinkNote(name: string, body: T.ThinkSaveRequest): Promise<T.ThinkWriteResult>;
  captureThink(text: string): Promise<T.ThinkWriteResult>;

  // backlog (local app only; never in share builds)
  listBacklog(): Promise<T.BacklogList>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
