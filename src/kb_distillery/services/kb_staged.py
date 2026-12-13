"""Sources held for a new knowledge base until the app runs on it (flag `kb.multi`).

The New knowledge base form takes dropped files or the path of a folder on this machine. The knowledge base is made
first (`init_kb.create`), then its sources wait in `<bases dir>/.staged/<id>/` (a dotdir, so discovery skips it; never
inside a kb, so nothing lands in its git repo before an ingest has read it). A folder path must lie inside the user's
home folder (not be it): the server never walks the rest of the disk. Once the app has restarted on the new
knowledge base, `take` hands them to the ingest one by one and removes each one it handed over.

Only what the ingest screen reads is held (`ingest_ui.UPLOAD_EXTS`), at most `MAX_FILES` files, each at most
`inbox_add.MAX_FILE_BYTES`. A folder gives its `raw/` when it has one (a repo of sources), hidden files and folders never.
"""
import os
import re
import shutil
import threading

from kb_distillery.config import kb as kbconfig

MAX_FILES = 100
MAX_DEPTH = 6                # folders below the picked one that are walked
_TAKE_LOCK = threading.Lock()
SOURCES_SUBDIR = "raw"       # a picked folder that is a repo of sources keeps them here (not a kb's raw tree)
_SAFE = re.compile(r"[^A-Za-z0-9._ -]+")


class StagedError(Exception):
    """A source set that cannot be held; `status` is the HTTP answer."""

    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.status = status


def _exts():
    from kb_distillery.services.ingest_ui import UPLOAD_EXTS
    return UPLOAD_EXTS


def _max_bytes():
    from kb_distillery.services.inbox_add import MAX_FILE_BYTES
    return MAX_FILE_BYTES


def staged_dir(kb_id: str) -> str:
    return os.path.join(kbconfig.bases_dir(), ".staged", kb_id)


def _clean_name(name: str) -> str:
    base = os.path.basename((name or "").replace("\\", "/")).strip()
    base = _SAFE.sub("-", base).lstrip(".")
    return base[:120]


def _why_not(name: str, size: int) -> str:
    ext = os.path.splitext(name)[1].lower()
    if ext not in _exts():
        return f"{ext or 'no extension'}: not a file the ingest reads"
    if size == 0:
        return "empty"
    if size > _max_bytes():
        return f"larger than {_max_bytes() >> 20} MB"
    return ""


def folder_files(folder: str) -> list[tuple[str, str]]:
    """(name, path) of the sources in a folder on this machine: its raw/ when it has one, hidden entries never, files
    the ingest does not read never, at most MAX_FILES. StagedError when the folder is not one."""
    root = os.path.realpath(os.path.expanduser((folder or "").strip()))
    home = os.path.realpath(os.path.expanduser("~"))
    if not folder or root == home or not root.startswith(home + os.sep):
        raise StagedError("pick a folder inside your home folder")
    if not os.path.isdir(root):
        raise StagedError(f"{folder!r} is not a folder")
    if os.path.isdir(os.path.join(root, SOURCES_SUBDIR)):
        root = os.path.join(root, SOURCES_SUBDIR)
    out: list[tuple[str, str]] = []
    depth0 = root.rstrip(os.sep).count(os.sep)
    for here, dirs, files in os.walk(root):
        deep = here.rstrip(os.sep).count(os.sep) - depth0 >= MAX_DEPTH
        dirs[:] = [] if deep else sorted(d for d in dirs if not d.startswith("."))
        for f in sorted(files):
            if f.startswith(".") or os.path.splitext(f)[1].lower() not in _exts():
                continue
            path = os.path.join(here, f)
            if os.path.islink(path) or not os.path.isfile(path):
                continue
            out.append((f, path))
            if len(out) >= MAX_FILES:
                return out
    return out


def check_folder(folder: str) -> None:
    """Refuse a folder before anything is created: it must exist and hold at least one source."""
    if not folder_files(folder):
        raise StagedError(f"{folder!r} holds no file the ingest reads ({', '.join(sorted(_exts()))})")


def _unique(target: str, name: str) -> str:
    stem, ext = os.path.splitext(name)
    candidate, n = name, 2
    while os.path.exists(os.path.join(target, candidate)):
        candidate, n = f"{stem}-{n}{ext}", n + 1
    return candidate


def drop(kb_id: str) -> None:
    """Forget every source held for `kb_id` (a stale set from an earlier knowledge base of that id, or a failed hold)."""
    shutil.rmtree(staged_dir(kb_id), ignore_errors=True)


def hold_files(kb_id: str, files: list[tuple[str, bytes]]) -> dict:
    """Hold uploaded `(name, bytes)` for `kb_id` -> {staged: [names], skipped: [{name, why}]}. Replaces any earlier set."""
    drop(kb_id)
    target = staged_dir(kb_id)
    staged, skipped = [], []
    for raw_name, data in files:
        name = _clean_name(raw_name)
        why = "no usable name" if not name else _why_not(name, len(data))
        if not why and len(staged) >= MAX_FILES:
            why = f"more than {MAX_FILES} files"
        if why:
            skipped.append({"name": raw_name or "?", "why": why})
            continue
        os.makedirs(target, exist_ok=True)
        name = _unique(target, name)
        with open(os.path.join(target, name), "wb") as fh:
            fh.write(data)
        staged.append(name)
    return {"staged": staged, "skipped": skipped}


def hold_folder(kb_id: str, folder: str) -> dict:
    """Hold the sources of a folder on this machine (copied, never moved) -> {staged, skipped, source}. Replaces any
    earlier set."""
    drop(kb_id)
    target = staged_dir(kb_id)
    staged, skipped = [], []
    for name, path in folder_files(folder):
        why = _why_not(name, os.path.getsize(path))
        if why:
            skipped.append({"name": name, "why": why})
            continue
        os.makedirs(target, exist_ok=True)
        clean = _unique(target, _clean_name(name) or "source")
        shutil.copyfile(path, os.path.join(target, clean))
        staged.append(clean)
    return {"staged": staged, "skipped": skipped, "source": os.path.realpath(os.path.expanduser(folder))}


def listing(kb_id: str | None) -> list[str]:
    """Names of the sources still held for `kb_id`, sorted."""
    target = staged_dir(kb_id) if kb_id else ""
    if not target or not os.path.isdir(target):
        return []
    return sorted(f for f in os.listdir(target) if not f.startswith(".") and os.path.isfile(os.path.join(target, f)))


def take(kb_id: str, start) -> dict:
    """Hand each held source to `start(name, data)` (-> a job id), removing each one it took -> {jobs, failed}.
    A source `start` refuses (any exception with a `message` or a text) stays held and is named in `failed`. One take
    at a time: a second caller (another tab) waits and then finds only what the first one left."""
    jobs, failed = [], []
    target = staged_dir(kb_id)
    with _TAKE_LOCK:
        for name in listing(kb_id):
            path = os.path.join(target, name)
            with open(path, "rb") as fh:
                data = fh.read()
            try:
                job_id = start(name, data)
            except Exception as e:                    # noqa: BLE001 — one refused source must not stop the others
                failed.append({"name": name, "error": getattr(e, "message", None) or str(e)})
                continue
            os.remove(path)
            jobs.append({"name": name, "job_id": job_id})
        if os.path.isdir(target) and not os.listdir(target):
            os.rmdir(target)
    return {"jobs": jobs, "failed": failed}
