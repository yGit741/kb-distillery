"""`ops protect set|list`: the one writer of meta/protect.json, and the guard every knowledge step passes.

The guard (`apply_to_step`, called by `core.commit_op` next to the favorites guard) checks the step against the levels
of the last commit (HEAD), so a step cannot lift its own protection:
  - a protected page the step changes beyond its level (`kb_distillery.vault.protect.violation`), and
  - an edit of meta/protect.json that lowers or removes a level
are refused unless the caller says the owner approved it (`confirm`: `ops commit --confirm-protected`, a proposal applied
with the owner's own accepts, a mark decided in the app). An approved step names the pages in a `KB-Protect-Approved`
trailer, so the approval is on record; a confirmed delete drops the page's mark in the same step and a rename moves it.

`set_level` is the owner's own switch (`ops protect set`, POST /api/protect): one knowledge step that carries its own
approval. Both refuse while an ops session is open (409) and put the file back as it was when the step fails.
"""
from __future__ import annotations

import os

from kb_distillery.git import commit_policy as cp
from kb_distillery.ops import core
from kb_distillery.vault import protect as pv
from kb_distillery.vault.protect import ProtectError

TRAILER = "KB-Protect-Approved"
OP = "refine"

__all__ = ["ProtectError", "TRAILER", "apply_to_step", "list_levels", "set_level", "violations"]


def _now_text(root, path):
    try:
        with open(os.path.join(root, path), encoding="utf-8", newline="") as f:
            return f.read()
    except OSError:
        return None


def _head_levels(root, paths=()) -> dict[str, str]:
    """The levels of the last commit. A damaged committed file fails closed: a step that changes a wiki page is refused
    until a step that changes no page repairs the file (meta/protect.json alone, checked as it is written)."""
    from . import favorite
    text = favorite._head_text(root, pv.PROTECT_REL)
    try:
        return pv.parse(text)
    except ProtectError as e:
        if not any(favorite._slug_of(p) for p in paths):
            return {}
        raise core.OpsError(f"{e} (in the last commit): repair the file and commit it on its own before changing "
                            "pages") from None


def violations(root, paths) -> dict[str, str]:
    """{slug: why} for each protected page (as of HEAD) that this step changes beyond its level, and each level the
    step's edit of meta/protect.json lowers or removes."""
    from . import favorite
    head = _head_levels(root, paths)
    out = {}
    if head:
        for path in paths:
            slug = favorite._slug_of(path)
            if slug and slug in head:
                why = pv.violation(head[slug], favorite._head_text(root, path), _now_text(root, path))
                if why:
                    out[slug] = why
    if pv.PROTECT_REL in paths:
        try:
            now = pv.parse(_now_text(root, pv.PROTECT_REL))
        except ProtectError as e:
            raise core.OpsError(str(e)) from None
        for slug, why in pv.lowered(head, now).items():
            out.setdefault(slug, why)
    return out


def _follow(root, paths, hit) -> list[str]:
    """After an approved step: a protected page it deleted loses its mark, one it renamed takes the mark to the new
    slug. Returns [PROTECT_REL] when the file changed."""
    from . import favorite
    head_text = favorite._head_text(root, pv.PROTECT_REL)
    if _now_text(root, pv.PROTECT_REL) != head_text:
        return []                       # the file carries edits this step does not commit: leave it as it is
    levels = pv.parse(head_text)
    gone = [p for p in paths if favorite._slug_of(p) in hit and favorite._slug_of(p) in levels
            and not os.path.exists(os.path.join(root, p))]
    if not gone:
        return []
    still = {os.path.basename(p)[:-3] for p in _pages(root).values()}
    gone = [p for p in gone if favorite._slug_of(p) not in still]
    if not gone:
        return []
    new = [p for p in paths if favorite._slug_of(p) and os.path.exists(os.path.join(root, p))
           and favorite._head_text(root, p) is None]
    moved = favorite._renames(root, gone, new)
    after = dict(levels)
    for p in gone:
        old = favorite._slug_of(p)
        level = after.pop(old)
        if old in moved and pv.rank(level) > pv.rank(after.get(moved[old])):
            after[moved[old]] = level
    if after == levels:
        return []
    pv.write(root, after)
    return [pv.PROTECT_REL]


def apply_to_step(root, paths, confirm=False) -> tuple[list[str], list[str]]:
    """Called by `core.commit_op` with the paths one knowledge step will commit. Raises `core.OpsError` when the step
    needs the owner's approval and `confirm` is not given. Returns (extra paths to commit, the protected pages it changes
    with approval, for the trailer)."""
    hit = violations(root, paths)
    if hit and not confirm:
        raise core.OpsError("; ".join(f"{s} is protected and {why}: this needs the owner's approval (accept it in "
                                      "Review, or pass --confirm-protected once the owner agrees)"
                                      for s, why in sorted(hit.items())))
    extra = _follow(root, paths, hit) if hit and pv.PROTECT_REL not in paths else []
    return extra, sorted(hit)


def hold_back(root, paths) -> tuple[list[str], dict[str, str]]:
    """For a step nobody approved (the nightly leftovers): (the paths it may commit, {slug: why} of the protected pages
    it holds back). A lowered level holds meta/protect.json back too. Raises `core.OpsError` like the guard when the
    committed file is damaged."""
    from . import favorite
    hit = violations(root, paths)
    if not hit:
        return list(paths), {}
    lowered = pv.PROTECT_REL in paths and pv.lowered(_head_levels(root, paths),
                                                    pv.parse(_now_text(root, pv.PROTECT_REL))) != {}
    held = {p for p in paths if favorite._slug_of(p) in hit}
    # a held page that was renamed by hand: its new page waits with it, so the rename is never split in two
    gone = [p for p in held if not os.path.exists(os.path.join(root, p))]
    new = [p for p in paths if favorite._slug_of(p) and p not in held and os.path.exists(os.path.join(root, p))
           and favorite._head_text(root, p) is None]
    held |= {p for p in new if favorite._slug_of(p) in set(favorite._renames(root, gone, new).values())} if gone else set()
    keep = [p for p in paths if p not in held and not (lowered and p == pv.PROTECT_REL)]
    return keep, hit


# ---------- set / list ----------

def _pages(root):
    from kb_distillery.vault import pages
    return {os.path.basename(rel)[:-3]: rel for rel in pages.wiki_page_files(root)}


def list_levels(root=core.ROOT) -> dict[str, str]:
    """{slug: structure | content} for every protected page."""
    return pv.load(root)


def _head(root):
    return core._git(root, "rev-parse", "-q", "--verify", "HEAD").stdout.strip()


def _undo_attempt(root, before, head):
    """A step that did not land: unstage the file and put it back as it was (a step that DID land is left alone)."""
    if _head(root) != head:
        return
    core._git(root, "reset", "-q", "--", pv.PROTECT_REL)
    pv.write_text(root, before)


def set_level(slug, level, root=core.ROOT, lint=True, push=True) -> dict:
    """Protect a page (`structure` | `content`) or lift its protection (`none`), as one knowledge step. This is the
    owner's own switch, so it carries its own approval. Returns {ok, sha, version, slug, level} (+ `reason: already`)."""
    level = str(level or pv.NONE).strip().lower()
    if level not in (pv.NONE, *pv.LEVELS):
        raise ProtectError(400, f"protect is one of {pv.NONE}, {', '.join(pv.LEVELS)}; got {level!r}")
    try:
        with core.ops_lock(root):
            s = core.current_session(root)
            if s:
                raise ProtectError(409, "an ops session is open (" + s["op"] + " " + s["target"] + ") - finish it first")
            before = pv.read_text(root)
            levels = pv.parse(before)
            if levels.get(slug, pv.NONE) == level:
                return {"ok": False, "reason": "already", "sha": None, "version": None, "slug": slug, "level": level}
            if level != pv.NONE and slug not in _pages(root):
                raise ProtectError(404, f"{slug!r} is not a wiki page")
            after = {k: v for k, v in levels.items() if k != slug}
            if level != pv.NONE:
                after[slug] = level
            pv.write(root, after)
            head = _head(root)
            try:
                sha = core.commit_op(OP, slug, f"protect {slug}: {level}", paths=[pv.PROTECT_REL], lint=lint, root=root,
                                     push=push, _locked=True, confirm_protected=True)
            except core.OpsError as e:
                _undo_attempt(root, before, head)
                raise ProtectError(409, "knowledge step refused: " + str(e)) from e
            except Exception as e:  # noqa: BLE001 - any failure leaves the working tree as it was
                if _head(root) == head:
                    _undo_attempt(root, before, head)
                    raise ProtectError(500, "knowledge step failed: " + str(e)) from e
                sha = _head(root)
            if not sha:
                _undo_attempt(root, before, head)
                raise ProtectError(409, "the change was not committed (the file is owned by another open session)")
            version = cp.last_version(root)
            return {"ok": True, "sha": sha, "version": ("kb-" + cp.fmt_version(version)) if version else None,
                    "slug": slug, "level": level}
    except core.OpsError as e:
        raise ProtectError(409, str(e)) from e
