"""GET /api/kb (the knowledge base this app serves), GET /api/kb/list (every one in the bases dir), GET /api/kb/stats
(their graph sizes), PUT /api/kb/{id}/star. Behind the runtime flag `kb.multi` (404 while it is off): GET /api/kb/kits,
POST /api/kb (a new, empty knowledge base) and POST /api/kb/switch (this server restarts itself on another one)."""
from fastapi import APIRouter, HTTPException

from kb_distillery.config import kb as kbconfig
from kb_distillery.server import relaunch
from kb_distillery.server.models.kb import KbCreate, KbGraphSizes, KbInfo, KbKits, KbList, KbStarPut, KbSwitch, KbSwitchPost
from kb_distillery.services import kb as svc

router = APIRouter(tags=["kb"])


@router.get("/api/kb", response_model=KbInfo, summary="The active knowledge base: kb.toml, folder, git, types")
def get_kb():
    return svc.active()


@router.get("/api/kb/list", response_model=KbList, summary="Knowledge bases the explorer can load")
def list_kbs():
    return svc.listing()


@router.get("/api/kb/stats", response_model=KbGraphSizes,
            summary="Graph size of every knowledge base: concepts, sources, concept-to-concept edges")
def kb_stats():
    return svc.graph_sizes()


@router.put("/api/kb/{kb_id}/star", response_model=KbList, responses={404: {}},
            summary="Star (or unstar) a knowledge base: starred ones lead the header menu")
def star_kb(kb_id: str, body: KbStarPut):
    if kb_id not in kbconfig.discover():
        raise HTTPException(404, f"no knowledge base {kb_id!r} in {kbconfig.bases_dir()}")
    svc.set_star(kb_id, body.starred)
    return svc.listing()


def _refuse(e: svc.KbActionError) -> HTTPException:
    return HTTPException(e.status, str(e))


@router.get("/api/kb/kits", response_model=KbKits, responses={404: {}},
            summary="The ontology kits a new knowledge base can start from")
def kb_kits():
    try:
        return svc.kits()
    except svc.KbActionError as e:
        raise _refuse(e) from None


@router.post("/api/kb", response_model=KbList, responses={404: {}, 409: {}, 422: {}},
             summary="Create a new, empty knowledge base in the bases dir (its own folder and git repo)")
def create_kb(body: KbCreate):
    from kb_distillery import init_kb
    try:
        kb_id, name = svc.check_create(body.id, body.name)
        init_kb.create(kb_id, name, body.kit, kbconfig.bases_dir())
    except svc.KbActionError as e:
        raise _refuse(e) from None
    except init_kb.InitError as e:
        raise HTTPException(422, str(e)) from None
    return svc.listing()


@router.post("/api/kb/switch", response_model=KbSwitch, responses={404: {}, 409: {}},
             summary="Restart this server on another knowledge base (same address); ask GET /api/kb for the new id")
def switch_kb(body: KbSwitchPost):
    try:
        out = svc.check_switch(body.id)
        relaunch.schedule(body.id)
    except svc.KbActionError as e:
        raise _refuse(e) from None
    except relaunch.RelaunchError as e:
        raise HTTPException(409, str(e)) from None
    return {"previous": out["from"], "to": out["to"], "name": out["name"]}
