"""GET /api/kb (the knowledge base this app serves), GET /api/kb/list (every one in the bases dir), GET /api/kb/stats
(their graph sizes), PUT /api/kb/{id}/star. Behind the runtime flag `kb.multi` (404 while it is off): GET /api/kb/kits,
POST /api/kb (a new, empty knowledge base), POST /api/kb/new (a new one with its sources held for the ingest),
GET /api/kb/staged and POST /api/kb/staged/ingest (the held sources of this one) and POST /api/kb/switch (this server
restarts itself on another one)."""
import shutil

from fastapi import APIRouter, Depends, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from kb_distillery.config import kb as kbconfig
from kb_distillery.server import relaunch
from kb_distillery.server.models.kb import (KbCreate, KbGraphSizes, KbInfo, KbKits, KbList, KbNew, KbStaged, KbStagedIngest,
                                            KbStarPut, KbSwitch, KbSwitchPost)
from kb_distillery.server.readonly import refuse_when_read_only
from kb_distillery.services import kb as svc
from kb_distillery.services import kb_staged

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


_NEW_FIELDS = ("id", "name", "kit", "folder")


@router.post("/api/kb/new", response_model=KbNew, responses={404: {}, 409: {}, 413: {}, 422: {}},
             summary="Create a knowledge base with its sources (multipart `files`, or JSON `folder` on this machine) held "
                     "for the ingest; POST /api/kb/switch then opens it",
             openapi_extra={"requestBody": {"content": {"multipart/form-data": {"schema": {"type": "object"}},
                                                         "application/json": {"schema": {"type": "object"}}}}})
async def create_kb_with_sources(request: Request):
    if (request.headers.get("content-type") or "").lower().startswith("multipart/"):
        form = await request.form()
        fields = {k: (v if isinstance(v := form.get(k), str) else "") for k in _NEW_FIELDS}
        files = [(f.filename or "", await f.read()) for f in form.getlist("files") if hasattr(f, "read")]
    else:
        try:
            body = await request.json()
        except ValueError:
            raise HTTPException(422, "send multipart (id, name, kit, files) or JSON {id, name, kit, folder}") from None
        if not isinstance(body, dict):
            raise HTTPException(422, "send a JSON object {id, name, kit, folder}")
        fields = {k: str(body.get(k) or "") for k in _NEW_FIELDS}
        files = []
    return await run_in_threadpool(_create_with_sources, fields, files)


def _create_with_sources(fields: dict, files: list) -> dict:
    from kb_distillery import init_kb
    folder = fields["folder"].strip()
    try:
        kb_id, name = svc.check_create(fields["id"], fields["name"])
        if folder:
            kb_staged.check_folder(folder)               # a bad folder is refused before anything is made
        root = init_kb.create(kb_id, name, fields["kit"] or "base", kbconfig.bases_dir())
        try:
            held = kb_staged.hold_folder(kb_id, folder) if folder else kb_staged.hold_files(kb_id, files)
        except (OSError, kb_staged.StagedError) as e:   # nothing half made: the new folder goes, so the id is free again
            kb_staged.drop(kb_id)
            shutil.rmtree(root, ignore_errors=True)
            raise kb_staged.StagedError(f"the sources could not be held ({e}); nothing was created") from None
    except svc.KbActionError as e:
        raise _refuse(e) from None
    except kb_staged.StagedError as e:
        raise HTTPException(e.status, str(e)) from None
    except init_kb.InitError as e:
        raise HTTPException(422, str(e)) from None
    return {"id": kb_id, "name": name, **held}


def _require_multi() -> None:
    if not svc.multi_on():
        raise HTTPException(404, "not found")


@router.get("/api/kb/staged", response_model=KbStaged, responses={404: {}},
            summary="Sources held for this knowledge base's ingest (made with POST /api/kb/new)")
def staged_sources():
    _require_multi()
    kb_id = svc.active_id()
    return {"kb": kb_id, "files": kb_staged.listing(kb_id)}


@router.post("/api/kb/staged/ingest", response_model=KbStagedIngest, responses={404: {}},
             dependencies=[Depends(refuse_when_read_only)],
             summary="Start one ingest job per held source of this knowledge base (each ends as a proposal on Review)")
def ingest_staged():
    from kb_distillery.services import ingest_ui
    _require_multi()
    kb_id = svc.active_id()
    if not kb_id:
        return {"kb": None, "jobs": [], "failed": []}
    out = kb_staged.take(kb_id, lambda name, data: ingest_ui.start_file(name, data)["job_id"])
    return {"kb": kb_id, **out}
