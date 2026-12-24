"""Protected pages: which changes to a wiki page need the owner's approval, kept at the kb level in `meta/protect.json`.

The file is committed knowledge, `{"v": 1, "pages": {"<slug>": "structure" | "content"}}`, slugs sorted:

    structure    deleting, retiring (redirect_to), renaming (title or slug), merging or splitting the page, and lowering
                 or removing its protection; prose edits under the same headings stay free
    content      every change to the page

Like the favorites (`kb_distillery.vault.favorites`), the page itself carries no field, so this is not a schema matter.
Only `ops protect set` writes the file (`kb_distillery.ops.protect`), as one knowledge step that is its own approval.
Every other step is checked against the levels of the last commit (HEAD), so a step cannot lift its own protection;
raising a level (none -> structure -> content) is always free. `violation` and `hunk_needs_owner` are the two rules the
knowledge-step guard and the proposal trust tiers follow.

Pure text and file logic: no HTTP, no commits. Every function that reads files takes the kb root explicitly.
"""
from __future__ import annotations

import contextlib
import json
import os
import re
import tempfile

PROTECT_REL = "meta/protect.json"
VERSION = 1
LEVELS = ("structure", "content")          # weakest first
NONE = "none"

_FM = re.compile(r"\A---[ \t]*\r?\n(.*?\r?\n)?---[ \t]*(?:\r?\n|\Z)", re.S)
_HEADING = re.compile(r"^(#{1,6})[ \t]+(.*?)[ \t#]*$")
_FENCE = re.compile(r"^[ \t]*(```|~~~)")
_SLUG = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


class ProtectError(Exception):
    """A refusal with an HTTP-ish status (400 invalid, 404 unknown, 405 read-only, 409 conflict) and a plain message."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


# ---------- the file ----------

def parse(text) -> dict[str, str]:
    """{slug: level} in `text` (None or blank = none). A damaged file is a 409: the owner fixes or removes it."""
    if text is None or not text.strip():
        return {}
    try:
        data = json.loads(text)
    except ValueError:
        raise ProtectError(409, f"{PROTECT_REL} is not valid JSON; fix or remove it") from None
    pages = data.get("pages") if isinstance(data, dict) else None
    if not isinstance(pages, dict):
        raise ProtectError(409, f'{PROTECT_REL} must be {{"v": {VERSION}, "pages": {{"<slug>": "structure"|"content"}}}}')
    out = {}
    for slug, level in pages.items():
        if not isinstance(slug, str) or not _SLUG.match(slug) or level not in LEVELS:
            raise ProtectError(409, f"{PROTECT_REL}: {slug!r}: {level!r} is not a page slug with a level "
                                    f"({', '.join(LEVELS)})")
        out[slug] = level
    return dict(sorted(out.items()))


def render(levels) -> str:
    """Deterministic file text: two-space indent, slugs sorted, trailing newline."""
    return json.dumps({"v": VERSION, "pages": dict(sorted(levels.items()))}, indent=2, ensure_ascii=False) + "\n"


def read_text(root):
    """The file's text, or None when the kb protects no page yet."""
    try:
        with open(os.path.join(root, PROTECT_REL), encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        return None


def load(root) -> dict[str, str]:
    return parse(read_text(root))


def write_text(root, text):
    """Write `text` to meta/protect.json (None removes the file). Atomic; the caller commits."""
    full = os.path.join(root, PROTECT_REL)
    if text is None:
        with contextlib.suppress(FileNotFoundError):
            os.remove(full)
        return
    os.makedirs(os.path.dirname(full), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(full), prefix=".tmp-", suffix=".part")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, full)
    except BaseException:
        with contextlib.suppress(OSError):
            os.remove(tmp)
        raise


def write(root, levels):
    """Write the levels (none left removes the file)."""
    write_text(root, render(levels) if levels else None)


# ---------- the rules ----------

def rank(level) -> int:
    return LEVELS.index(level) + 1 if level in LEVELS else 0


def field(text, key):
    """The scalar value of a top-level front-matter key, unquoted; "" when the page has no such key."""
    m = _FM.match(text or "")
    front = (m.group(1) or "") if m else ""
    f = re.search(rf"^{re.escape(key)}:[ \t]*(.*?)[ \t]*$", front, re.M)
    return f.group(1).split(" #", 1)[0].strip().strip("'\"") if f else ""


def outline(text) -> list[str]:
    """The page's headings in order (`## Details` -> `2 Details`), fenced code skipped."""
    m = _FM.match(text or "")
    body = (text or "")[m.end():] if m else (text or "")
    out, fenced = [], False
    for line in body.splitlines():
        if _FENCE.match(line):
            fenced = not fenced
            continue
        h = None if fenced else _HEADING.match(line)
        if h:
            out.append(f"{len(h.group(1))} {h.group(2).strip()}")
    return out


def violation(level, before, after) -> str | None:
    """Why changing a page protected at `level` from `before` to `after` (None = deleted) needs the owner's approval,
    or None when it does not. An unprotected page, or one that did not exist (`before` None), never needs it."""
    if level not in LEVELS or before is None or before == after:
        return None
    if after is None:
        return "the page is deleted"
    if level == "content":
        return "the page is changed"
    if field(after, "redirect_to") and not field(before, "redirect_to"):
        return "the page is retired (redirect_to)"
    if field(after, "title") != field(before, "title"):
        return "the page is renamed"
    if outline(after) != outline(before):
        return "its headings change (a merge, a split or a restructure)"
    return None


def lowered(before_levels, after_levels) -> dict[str, str]:
    """{slug: why} for each page whose protection `after_levels` lowers or removes (raising is free)."""
    out = {}
    for slug, level in before_levels.items():
        now = after_levels.get(slug)
        if rank(now) < rank(level):
            out[slug] = f"its protection ({level}) is {'lowered to ' + now if now else 'removed'}"
    return out


def hunk_needs_owner(level, hunk, restructure=False) -> bool:
    """True when a proposal hunk on a page protected at `level` needs the owner's explicit accept (never a bulk or a
    pre-marked one). `restructure`: the proposal is a merge, a split or an extract, so its page edits reshape the page."""
    if level == "content":
        return True
    if level != "structure":
        return False
    op = hunk.get("op")
    if op in ("tombstone_page", "move_block", "set_frontmatter"):
        return True
    if op != "edit_page":
        return False                       # a retargeted link leaves the page's shape alone
    if restructure:
        return True
    before, after = hunk.get("before") or "", hunk.get("after") or ""
    if outline(before) != outline(after):
        return True
    if _FM.match(before) or _FM.match(after):
        return (field(before, "title") != field(after, "title")
                or bool(field(after, "redirect_to")) != bool(field(before, "redirect_to")))
    return False
