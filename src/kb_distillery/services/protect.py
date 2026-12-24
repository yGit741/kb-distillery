"""Protected pages for the HTTP routes (`kb_distillery.server.routers.protect`).

Reads come from `meta/protect.json` (`kb_distillery.vault.protect`). The one write goes through
`kb_distillery.ops.protect.set_level`, the function behind `distill ops protect set`: one knowledge step, never a direct
VCS call from here. Read-only exactly like the favorites: another knowledge base shown with `?kb=` and a server started
with `KB_READ_ONLY=1` refuse the write with 405.
"""
from __future__ import annotations

from kb_distillery.ops import protect as ops_protect
from kb_distillery.services import favorites as fav_svc
from kb_distillery.vault import protect as pv
from kb_distillery.vault.favorites import FavoritesError
from kb_distillery.vault.protect import ProtectError


def _root(kb="", write=False):
    try:
        return fav_svc._writable_root(kb) if write else fav_svc._root(kb)
    except FavoritesError as e:
        raise ProtectError(e.status, str(e).replace("favorites", "protection")) from None


def list_protected(kb=""):
    return {"pages": pv.load(_root(kb))}


def set_protect(slug, level, kb=""):
    return ops_protect.set_level(slug, level, root=_root(kb, write=True))
