from typing import Literal

from kb_distillery.server.models.base import ApiModel


class KbGitState(ApiModel):
    repo: bool                      # the folder is its own git repository
    branch: str
    last_tag: str                   # newest kb-x.y.z snapshot tag, "" when none
    dirty: int                      # uncommitted paths (incl. untracked)


class KbType(ApiModel):
    id: str
    label: str
    layer: Literal["source", "collection", "concept"]
    prefix: str
    color: str
    maturities: list[str]


class KbDigestPart(ApiModel):
    part: str                       # focus.md | types.md
    origin: Literal["kb", "explorer"]
    path: str


class KbInfo(ApiModel):
    """The knowledge base this app serves: kb.toml facts, where it is, its types, what it overrides."""
    id: str | None
    name: str
    root: str
    read_only: bool                 # example kb, `[kb] read_only` or $KB_READ_ONLY: no write is accepted
    config: str | None
    schema_version: str
    git: KbGitState
    think_root: str
    think_git: KbGitState
    types: list[KbType]
    areas: list[str]
    source_fields: list[str]
    digest: list[KbDigestPart]
    flags_registry: Literal["explorer", "kb"]
    meta_overrides: list[str]
    bases_dir: str
    relaunch: str


class KbRow(ApiModel):
    id: str
    root: str
    name: str
    schema_version: str
    error: str
    git: KbGitState
    active: bool
    starred: bool                   # pinned to the top of the header menu (<bases dir>/.stars.json)


class KbStarPut(ApiModel):
    starred: bool


class KbList(ApiModel):
    bases_dir: str
    think_root: str
    active: str | None
    kbs: list[KbRow]


class KbGraphSize(ApiModel):
    concepts: int                   # concept-layer nodes
    sources: int                    # source-layer nodes
    edges: int                      # concept-to-concept pairs, one per pair


class KbGraphSizes(ApiModel):
    kbs: dict[str, KbGraphSize]     # by knowledge base id; one that does not load is absent
    pending: list[str] = []         # ids being counted in the background (ask again while this is not empty)


class KbKit(ApiModel):
    id: str
    description: str


class KbKits(ApiModel):
    kits: list[KbKit]               # the ontology kits a new knowledge base can start from, `base` first


class KbCreate(ApiModel):
    id: str                         # the folder name under the bases dir: lowercase letters, digits and dashes
    name: str = ""                  # shown in the header; the id when empty
    kit: str = "base"


class KbSwitchPost(ApiModel):
    id: str


class KbSwitch(ApiModel):
    """The server is restarting on `to`: ask GET /api/kb until its id is `to`, then reload the page."""
    previous: str | None            # the id this app served until now
    to: str
    name: str


class KbSkipped(ApiModel):
    name: str
    why: str


class KbNew(ApiModel):
    """A new knowledge base and the sources held for its ingest; POST /api/kb/switch opens it."""
    id: str
    name: str
    staged: list[str]               # names held in the bases dir until the app runs on it
    skipped: list[KbSkipped] = []   # files not held, each with the reason
    source: str | None = None       # the folder they were copied from, when one was given


class KbStaged(ApiModel):
    kb: str | None
    files: list[str]                # sources held for this knowledge base, not yet ingested


class KbStagedJob(ApiModel):
    name: str
    job_id: str


class KbStagedFailure(ApiModel):
    name: str
    error: str


class KbStagedIngest(ApiModel):
    kb: str | None
    jobs: list[KbStagedJob]         # one ingest job per source; each ends as a proposal on Review
    failed: list[KbStagedFailure] = []   # refused sources stay held
