import type { ShareBlob } from "@/share/blob";
import { findPaths, searchPages } from "@/share/search";
import { sourceOf } from "@/lib/okf/pageSource";
import { ApiError, type DataSource } from "./datasource";

const NOT_SHARED = "not available in the shared view";

/**
 * Static share build: the data is a JSON blob baked into the page (`<script id="kb-data">`, read into
 * `globalThis.KB_EMBEDDED` by main.tsx). Read-only: graph, pages, page detail, search, shortest path,
 * the lifecycle snapshot (private profile) and the share status chip (always empty here). Everything
 * else (chat, ops, health, pipeline, raw, corpus, scopes, digest) rejects with a 404 ApiError; the
 * share builds do not even include those screens, this is the safety net for shared components.
 *
 * Without a blob (unit tests, a normal app load) every method rejects, as before.
 */
export function createEmbeddedDataSource(blob: ShareBlob | undefined = globalThis.KB_EMBEDDED): DataSource {
  const absent = async (): Promise<never> => {
    throw new ApiError(blob ? NOT_SHARED : "embedded data source: no data baked into this page", 404);
  };
  const base: DataSource = {
    kind: "embedded",
    getLifecycle: absent,
    getShareStatus: absent,
    getHealth: absent,
    getKnowledgeHealth: absent,
    getEmbedding: absent,
    getEmbeddingPairs: absent,
    nameEmbedding: absent,
    getKb: absent,
    listKbs: absent,
    getKbStats: absent,
    starKb: absent,
    previewKbImport: absent,
    importKb: absent,
    getKbLibrary: absent,
    setKbLibrary: absent,
    getKbInbox: absent,
    pullKbInbox: absent,
    addInboxFiles: absent,
    linkInboxFolder: absent,
    listDrafts: absent,
    createDraft: absent,
    getDraft: absent,
    discardDraft: absent,
    addDraftFiles: absent,
    addDraftUrl: absent,
    removeDraftItem: absent,
    setDraftLinks: absent,
    fetchDraftLinks: absent,
    promoteDraft: absent,
    previewDraft: absent,
    getOps: absent,
    getGraph: absent,
    getGraphNodes: absent,
    getCitations: absent,
    getArtifacts: async () => null,
    listGraphQueries: absent,
    runCypher: absent,
    runGraphQuery: absent,
    shapeGraph: absent,
    layersFromText: absent,
    routeLine: absent,
    getRelationProposals: absent,
    listProposals: absent,
    getProposalInbox: absent,
    rebaseProposal: absent,
    getProposalFeed: absent,
    undoProposal: absent,
    getProposal: absent,
    getProposalRender: absent,
    decideProposal: absent,
    applyProposal: absent,
    rejectProposal: absent,
    getRestructureBlocks: absent,
    getMergePreview: absent,
    restructureMerge: absent,
    restructureSplit: absent,
    restructureExtract: absent,
    getPageHistory: absent,
    comparePage: absent,
    restorePage: absent,
    listViews: absent,
    listReadyViews: absent,
    listRecent: absent,
    addRecent: absent,
    listPages: absent,
    getPage: absent,
    getPageSources: absent,
    postPageChat: absent,
    getPageChat: absent,
    listPageFlags: absent,
    addPageFlag: absent,
    deletePageFlag: absent,
    fixPageFlags: absent,
    getMark: absent,
    resolveMark: absent,
    fixMark: absent,
    applyMark: absent,
    searchMentions: absent,
    getPageSource: absent,
    search: absent,
    searchText: absent,
    searchSimilar: absent,
    findPath: absent,
    getPipeline: absent,
    getCorpus: absent,
    getRawPreview: absent,
    getRawCard: absent,
    rawThumbUrl: () => null,
    rawFileUrl: () => null,
    getRawTranscript: absent,
    getRawText: absent,
    digestRaw: absent,
    previewDigest: absent,
    startIngest: absent,
    getIngestJob: absent,
    listIngest: absent,
    ingestEvents: absent,
    startDigestJob: absent,
    listDigestJobs: absent,
    cancelDigestJob: absent,
    getVideo: absent,
    listScopes: absent,
    getScope: absent,
    resolveScope: absent,
    saveScope: absent,
    deleteScope: absent,
    duplicateScope: absent,
    getChatStatus: absent,
    getChatSettings: absent,
    updateChatSettings: absent,
    getChatPrompts: absent,
    getChatKeys: absent,
    addChatKey: absent,
    removeChatKey: absent,
    saveChat: absent,
    answerChat: absent,
    sendChatMessage: absent,
    chatStream: absent,
    listSessions: absent,
    getSession: absent,
    putSession: absent,
    renameSession: absent,
    deleteSession: absent,
    listChatSkills: absent,
    putChatSkills: absent,
    listBacklog: absent,
    listThink: absent,
    getThinkNote: absent,
    saveThinkNote: absent,
    captureThink: absent,
  };
  if (!blob) return base;
  const data = blob;
  return {
    ...base,
    getGraph: async () => data.graph,
    getGraphNodes: async () => data.graph.nodes,
    getArtifacts: async () => data.artifacts ?? null,
    listPages: async () => data.index,
    getPage: async (slug) => {
      const page = data.pages[slug];
      if (!page) throw new ApiError("not found", 404);
      return page;
    },
    getPageSource: async (slug) => {
      const page = data.pages[slug];
      if (!page) throw new ApiError("not found", 404);
      return sourceOf(page.frontmatter, page.markdown);
    },
    search: async (q, limit) => searchPages(data, q, limit),
    searchText: async (q) => ({ query: q, hits: [] }),
    findPath: async (a, b) => {
      const r = findPaths(data, a, b);
      if (!r) throw new ApiError("not found", 404);
      return r;
    },
    getCitations: async () => {
      if (!data.citations) throw new ApiError(NOT_SHARED, 404);
      return data.citations;
    },
    getLifecycle: async () => {
      if (!data.lifecycle) throw new ApiError(NOT_SHARED, 404);
      const l = data.lifecycle;
      // The snapshot was captured by the share builder: no local policy state, JSON-safe stats keys.
      return { ...l, policy: { ...l.policy, hooks_installed: l.policy?.hooks_installed ?? false } };
    },
    listViews: async () => ({ views: data.views ?? [] }),
    listReadyViews: async () => ({ views: data.readyViews ?? [] }),
    getShareStatus: async () => ({ status: null, chip: null }),
    getRawCard: async (slug) => {
      const card = data.rawCards?.[slug];
      if (!card) throw new ApiError(NOT_SHARED, 404);
      return card;
    },
  };
}
