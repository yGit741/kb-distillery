"""The draft space (mirrors kb_distillery.services.draft_space)."""
from kb_distillery.server.models.base import ApiModel
from kb_distillery.server.models.inbox_add import InboxFileResult
from kb_distillery.server.models.proposals import Backend


class DraftLink(ApiModel):
    """One link of a captured video's description. `picked` is the tick; `item` is the id of the item it was fetched
    into ("" while it is not fetched); `error` says why a fetch failed."""
    url: str
    label: str
    picked: bool
    why: str                        # one phrase on why it is ticked or not
    item: str = ""
    error: str = ""


class DraftPreview(ApiModel):
    kb: str                         # the knowledge base the item was previewed in
    job_id: str                     # the ingest job (GET /api/ingest/{job_id}); it ends as one proposal
    at: str


class DraftItem(ApiModel):
    id: str
    kind: str                       # file | video | page
    name: str                       # the file kept in the draft
    size: int
    added: str
    url: str = ""                   # where a video or page came from
    title: str = ""
    links: list[DraftLink] = []
    from_item: str = ""             # the item whose ticked link gave this one
    promoted_to: list[str] = []     # ids of the knowledge bases that took it
    previews: list[DraftPreview] = []


class DraftPromotion(ApiModel):
    kb: str
    at: str
    commit: str | None = None
    version: str | None = None
    files: list[InboxFileResult] = []


class Draft(ApiModel):
    id: str
    title: str
    created: str
    updated: str
    items: list[DraftItem]
    promoted: list[DraftPromotion]


class DraftSummary(ApiModel):
    id: str
    title: str
    created: str
    updated: str
    items: int
    promoted: list[str]             # knowledge base ids, one per promotion


class DraftList(ApiModel):
    dir: str                        # the folder that holds the drafts, outside every knowledge base
    drafts: list[DraftSummary]


class DraftCreate(ApiModel):
    title: str = ""


class DraftUrl(ApiModel):
    url: str


class DraftLinksPut(ApiModel):
    picked: list[str]               # the urls to tick; every other link of the item is unticked


class DraftRefused(ApiModel):
    name: str
    reason: str


class DraftFilesResult(ApiModel):
    draft: Draft
    refused: list[DraftRefused]


class DraftPromotePost(ApiModel):
    kb: str
    items: list[str] = []           # item ids; empty = the whole draft


class DraftPreviewPost(ApiModel):
    items: list[str] = []           # item ids; empty = the whole draft
    tier: str | None = None         # listed | easy | full | deep (default full)
    backend: Backend | None = None  # model backend of the digest (default $KB_LLM_BACKEND, then subscription)


class DraftPreviewJob(ApiModel):
    item: str
    name: str
    job_id: str


class DraftPreviewResult(ApiModel):
    draft: Draft
    kb: str
    jobs: list[DraftPreviewJob]
    refused: list[DraftRefused]


class DraftPromoteResult(ApiModel):
    draft: Draft
    kb: str
    files: list[InboxFileResult]
    commit: str | None = None
    version: str | None = None
