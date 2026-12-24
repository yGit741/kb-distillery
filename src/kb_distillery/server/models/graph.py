"""Models of GET /api/graph — the wiki link graph (nodes, links, facets; `layer=raw` adds the data layer)."""
from pydantic import Field

from kb_distillery.server.models.base import ApiModel


class GraphNode(ApiModel):
    id: str                              # the slug; `<kb>:<slug>` when several knowledge bases share the canvas
    kb: str | None = None                # the knowledge base the page is from
    slug: str | None = None
    label: str = ""
    title: str = ""
    type: str = ""
    layer: str = ""                      # source | collection | concept
    maturity: str = ""                   # the reading lifecycle (was `status`)
    depth: str = ""                      # listed | easy | full | deep (sources)
    areas: list[str] = []
    year: int | None = None
    inDegree: int = 0
    outDegree: int = 0
    path: str = ""
    added: str = ""                      # YYYY-MM-DD: first commit that touched the page ("" without git history)
    changed: str = ""                    # YYYY-MM-DD: last commit that touched it
    preview: str = ""
    properties: dict[str, str] = {}


class GraphLink(ApiModel):
    source: str
    target: str
    kind: str = "wikilink"               # wikilink | related | book


class GraphRelation(GraphLink):
    """A typed relation (flag `graph-relations`, kb_distillery.graph.relations), keyed (source, target, kind)."""
    kind: str                            # a stored kind from kb.toml [edges] types, or mentions | shares-source |
                                         # advisor-of | student-of | name-match | collaborates-with | similar-to | cites
    origin: str                          # stored (the page's `relations:` block) | computed
    note: str = ""
    weight: float = 1.0


class ConceptLink(ApiModel):
    source: str
    target: str
    shared: int


class GraphFacets(ApiModel):
    types: list[str] = []
    maturities: list[str] = []
    areas: list[str] = []


class GraphKb(ApiModel):
    id: str
    name: str = ""
    active: bool = False                 # the server's own knowledge base (the only one that can be edited)


class GraphCrossKbSkip(ApiModel):
    kbs: list[str]                       # one id (no vectors) or two (their vectors do not compare)
    reason: str


class GraphCrossKb(ApiModel):
    """The `near-kb` relations of a canvas with several knowledge bases: computed from each one's card vectors for
    this view only, never stored in a page."""
    kind: str
    relations: int
    min_cosine: float
    skipped: list[GraphCrossKbSkip] = []


class GraphSnapshot(ApiModel):
    generated_at: str
    etag: str
    node_count: int
    link_count: int
    nodes: list[GraphNode]
    links: list[GraphLink]
    schema_: dict = Field(default_factory=dict, alias="schema")
    concept_links: list[ConceptLink] = []
    facets: GraphFacets = GraphFacets()
    layer: str | None = None             # "raw" when the data layer is merged in
    kbs: list[GraphKb] | None = None     # the knowledge bases on the canvas
    relations: list[GraphRelation] | None = None   # typed relations; null while the graph-relations flag is off
    cross_kb: GraphCrossKb | None = None            # flag graph.all-kbs, several knowledge bases: what was compared


class GraphNearHit(ApiModel):
    kb: str                              # the other knowledge base
    slug: str
    title: str
    type: str
    sim: float                           # cosine of the two card vectors, 0..1


class GraphNearKb(ApiModel):
    name: str


class GraphNearFile(ApiModel):
    """Per page of one knowledge base, its closest pages in the other knowledge bases (card vectors, best first).
    Computed when asked, never written into a page."""
    kb: str
    model: str | None = None
    k: int
    floor: float                         # hits below this cosine are left out
    kbs: dict[str, GraphNearKb]          # the other knowledge bases named in `pages`
    pages: dict[str, list[GraphNearHit]]
