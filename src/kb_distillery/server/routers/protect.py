"""Protected pages (`meta/protect.json`, one knowledge step per change).

A protected page is changed beyond its level only with the owner's approval: an explicit accept in Review, or this
switch. Setting the level a page already has is a no-op: `ok: false` with `reason: already`. A read-only knowledge base
answers the write with 405.
"""
from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

from kb_distillery.server.models.protect import ProtectList, ProtectSetRequest, ProtectStep
from kb_distillery.services import protect as svc
from kb_distillery.vault.protect import ProtectError

router = APIRouter(tags=["protect"])

KB = Query("", description="another knowledge base id (read-only, multi-kb mode); empty = the server's own")


@router.get("/api/protect", response_model=ProtectList, summary="Protected pages (slug -> structure | content)")
def list_protected(kb: str = KB):
    try:
        return svc.list_protected(kb)
    except ProtectError as e:
        return JSONResponse({"error": str(e)}, status_code=e.status)


@router.post("/api/protect", response_model=ProtectStep, summary="Set a page's protection (one knowledge step)")
def set_protect(body: ProtectSetRequest, kb: str = KB):
    try:
        return svc.set_protect(body.slug, body.level, kb=kb)
    except ProtectError as e:
        return JSONResponse({"error": str(e)}, status_code=e.status)
