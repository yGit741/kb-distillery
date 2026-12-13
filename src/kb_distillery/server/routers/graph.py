"""GET /api/graph — the wiki link graph; `?layer=raw` merges the private data layer in; `?kb=a,b` shows other
knowledge bases (read-only), several on one canvas with ids `<kb>:<slug>`; with the runtime flag `graph.all-kbs`
(and `graph-relations`) that canvas also carries `near-kb` relations between pages of different knowledge bases (kb_distillery.graph.cross_kb).
GET /api/graph/near (flag `graph.all-kbs`): per page of one knowledge base, its closest pages in the others (kb_distillery.search.near)."""
import logging
import os

from fastapi import APIRouter, HTTPException, Query

from kb_distillery.server.models.graph import GraphNearFile, GraphSnapshot
from kb_distillery.services import kbview
from kb_distillery.services.pages import _flag_on
from kb_distillery.graph import cross_kb
from kb_distillery.graph.cache import cached_graph_snapshot
from kb_distillery.graph.snapshot import merge_snapshots

log = logging.getLogger(__name__)
router = APIRouter(tags=["graph"])


@router.get("/api/graph", response_model=GraphSnapshot, summary="Wiki link graph",
            responses={400: {"description": "raw layer of another knowledge base"},
                       404: {"description": "unknown knowledge base"}})
def get_graph(layer: str = Query("", description="`raw` adds the data layer; anything else is ignored"),
              kb: str = Query("", description="comma-separated knowledge base ids; empty = the server's own")):
    raw = "raw" if layer == "raw" else None
    ids = list(dict.fromkeys(k.strip() for k in kb.split(",") if k.strip()))
    try:
        views = [kbview.view(i) for i in ids] or [kbview.active_view()]
    except KeyError as e:
        raise HTTPException(404, f"unknown knowledge base {e.args[0]!r}") from None
    if raw and not all(v.active for v in views):
        raise HTTPException(400, "the raw layer is only available for the server's own knowledge base")
    if len(views) == 1:
        v = views[0]
        snap = cached_graph_snapshot(layer=raw, view=None if v.active else v)
        snap["kbs"] = [{"id": v.id, "name": v.name, "active": v.active}]
        return snap
    merged = merge_snapshots([(v, cached_graph_snapshot(view=None if v.active else v)) for v in views])
    # nearness between the knowledge bases, computed for this view only. It rides on the typed relations, so it is
    # sent only while those are (flag graph-relations): a client that reads "relations present" as that flag stays right
    if merged.get("relations") is not None and _flag_on(cross_kb.FLAG):
        try:
            merged = cross_kb.add_to(merged, views)
        except Exception:      # noqa: BLE001 — nearness is an overlay: the canvas keeps its graph without it
            log.exception("near-kb relations could not be computed; the graph is sent without them")
    return merged


@router.get("/api/graph/near", response_model=GraphNearFile, summary="Closest pages in the other knowledge bases, per page",
            responses={404: {"description": "flag off, unknown knowledge base, or no page vectors"}})
def get_near(kb: str = Query("", description="the knowledge base whose pages are asked about; empty = the server's own"),
             pages: bool = Query(True, description="false: only which knowledge bases compare (`kbs`), no similarity is computed")):
    if not _flag_on(cross_kb.FLAG):
        raise HTTPException(404, "not found")
    from kb_distillery.search import near
    try:
        view = kbview.view(kb.strip()) if kb.strip() else kbview.active_view()
    except KeyError:
        raise HTTPException(404, f"unknown knowledge base {kb!r}") from None
    known = near.roots()
    if view.id and os.path.isfile(os.path.join(view.root or "", near.VECTORS_REL)):
        known[view.id] = view.root                 # the server's own may live outside the bases dir
    if not pages:
        kbs = near.neighbour_kbs(view.id, known=known) if view.id else None
        data = None if kbs is None else {"kb": view.id, "k": near.K, "floor": near.FLOOR, "kbs": kbs, "pages": {}}
    else:
        data = near.near_file(view.id, known=known) if view.id else None
    if data is None:
        raise HTTPException(404, f"{view.name or 'this knowledge base'} has no page vectors: run `pixi run vectors-build`")
    return data
