"""/api/draft-space: drafts outside every knowledge base (runtime flag `drafts.capture`; every route is 404 while it is off).

GET  /api/draft-space                                  the drafts, newest first
POST /api/draft-space                                  a new, empty draft
GET  /api/draft-space/{id}                             one draft with its items
DELETE /api/draft-space/{id}                           discard it
POST /api/draft-space/{id}/files                       drop files in (multipart; the 64 MB upload cap)
POST /api/draft-space/{id}/urls                        capture an address: a video's transcript and links, or a page
DELETE /api/draft-space/{id}/items/{item}              take one item out
PUT  /api/draft-space/{id}/items/{item}/links          set the ticks
POST /api/draft-space/{id}/items/{item}/links/fetch    fetch the ticked links, one level deep
POST /api/draft-space/{id}/promote                     hand the files to one knowledge base's inbox
POST /api/draft-space/{id}/preview                     (flag `drafts.preview`) one ingest job per item in the active
                                                       knowledge base; each ends as a proposal to review

Only preview calls a model (through the ingest job, with the run's `backend`). Nothing is written into a knowledge base before promote; a server started with KB_READ_ONLY=1
answers every write with 405.
"""
from fastapi import APIRouter, File, HTTPException, UploadFile

from kb_distillery.server.models.draft_space import (
    Draft,
    DraftCreate,
    DraftFilesResult,
    DraftLinksPut,
    DraftList,
    DraftPreviewPost,
    DraftPreviewResult,
    DraftPromotePost,
    DraftPromoteResult,
    DraftUrl,
)
from kb_distillery.services import draft_space as svc

router = APIRouter(tags=["draft-space"])
ERRORS = {404: {}, 405: {}, 409: {}, 413: {}, 422: {}, 502: {}}
BASE = "/api/draft-space"


def _relay(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except svc.DraftError as e:
        raise HTTPException(e.status, e.message) from None


@router.get(BASE, response_model=DraftList, responses=ERRORS, summary="The drafts, newest first")
def list_drafts():
    return _relay(svc.list_drafts)


@router.post(BASE, response_model=Draft, responses=ERRORS, summary="A new, empty draft")
def create_draft(body: DraftCreate):
    return _relay(svc.create, body.title)


@router.get(BASE + "/{draft_id}", response_model=Draft, responses=ERRORS, summary="One draft with its items")
def get_draft(draft_id: str):
    return _relay(svc.get, draft_id)


@router.delete(BASE + "/{draft_id}", response_model=DraftList, responses=ERRORS,
               summary="Discard a draft and everything captured in it")
def discard_draft(draft_id: str):
    return _relay(svc.discard, draft_id)


@router.post(BASE + "/{draft_id}/files", response_model=DraftFilesResult, responses=ERRORS,
             summary="Drop files into a draft (stored as they are, no model call)")
def add_files(draft_id: str, files: list[UploadFile] = File(...)):
    return _relay(svc.add_files, draft_id, [(f.filename or "", f.file.read()) for f in files])


@router.post(BASE + "/{draft_id}/urls", response_model=Draft, responses=ERRORS,
             summary="Capture an address: a video's transcript and the links of its description, or a page as it is")
def add_url(draft_id: str, body: DraftUrl):
    return _relay(svc.add_url, draft_id, body.url)


@router.delete(BASE + "/{draft_id}/items/{item_id}", response_model=Draft, responses=ERRORS,
               summary="Take one item out of a draft")
def remove_item(draft_id: str, item_id: str):
    return _relay(svc.remove_item, draft_id, item_id)


@router.put(BASE + "/{draft_id}/items/{item_id}/links", response_model=Draft, responses=ERRORS,
            summary="Set which links of an item are ticked")
def set_links(draft_id: str, item_id: str, body: DraftLinksPut):
    return _relay(svc.set_links, draft_id, item_id, body.picked)


@router.post(BASE + "/{draft_id}/items/{item_id}/links/fetch", response_model=Draft, responses=ERRORS,
             summary="Fetch the ticked links of an item into the draft, one level deep")
def fetch_links(draft_id: str, item_id: str):
    return _relay(svc.fetch_links, draft_id, item_id)


@router.post(BASE + "/{draft_id}/promote", response_model=DraftPromoteResult, responses=ERRORS,
             summary="Hand a draft's files to one knowledge base's inbox (one knowledge step there)")
def promote(draft_id: str, body: DraftPromotePost):
    return _relay(svc.promote, draft_id, body.kb, body.items)


@router.post(BASE + "/{draft_id}/preview", response_model=DraftPreviewResult, responses=ERRORS,
             summary="What would these items change? One ingest job per item in the active knowledge base, each ending as a proposal")
def preview(draft_id: str, body: DraftPreviewPost):
    return _relay(svc.preview, draft_id, body.items, body.tier, body.backend)
