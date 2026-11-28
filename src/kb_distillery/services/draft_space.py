"""The draft space: a holding area outside every knowledge base (runtime flag `drafts.capture`).

A draft is a folder `<bases dir>/.drafts/<id>/` (a dot folder, so discovery never takes it for a knowledge base):

  draft.json               {id, title, created, updated, items: [...], promoted: [...]}
  items/<item id>/<file>   the captured bytes: an uploaded file, a video transcript (.md), a saved page (.html, .pdf)

Capture calls no model and writes into no knowledge base: a dropped file is stored as it is; a video URL becomes its
transcript plus the links of its description, each ticked or not (`classify_links`); a ticked link is fetched once, one
level deep, and the page it gives lists no links of its own. `promote` hands the files of a draft to ONE knowledge
base's inbox through `services.inbox_add` (one `kb(catalog)` step there): in this process for the active one, in a child
process started with `--kb <id>` for any other, because a process works on exactly one knowledge base.

`preview` (runtime flag `drafts.preview`) is the what-if: each chosen item becomes one ingest job of
`services.ingest_ui` in the ACTIVE knowledge base (the model call goes through `kb_distillery.llm` with the run's
`backend`), and comes back as one proposal the owner reviews; no page is written before that proposal is applied.
The ingest job files the raw source into that knowledge base first, as every ingest from the app does.

Read-only: a server started with KB_READ_ONLY=1 takes no draft at all. An app opened on a read-only knowledge base
(an example, `[kb] read_only`) still does, because a draft is not in that knowledge base; promote and preview then
refuse that knowledge base as a target. One server process owns the drafts folder (the lock is in-process).

HTTP-free: `kb_distillery.server.routers.draft_space` relays `DraftError(status, message)`.
"""
from __future__ import annotations

import contextlib
import datetime
import html
import http.client
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import zlib

from kb_distillery.config import kb as kbconfig
from kb_distillery.config import net, paths

FLAG = "drafts.capture"
PREVIEW_FLAG = "drafts.preview"
DIR_NAME = ".drafts"
META = "draft.json"
MAX_ITEMS = 200
MAX_FILE_BYTES = 64 * 1024 * 1024
MAX_PAGE_BYTES = 8 * 1024 * 1024
FETCH_TIMEOUT = 20             # seconds one socket read may wait
FETCH_DEADLINE = 45            # seconds one page may take in all, redirects included
MAX_REDIRECTS = 5
MAX_LINKS_PER_FETCH = 12       # ticked links fetched by one request; the rest wait for the next click
PROMOTE_TIMEOUT = 600
SUB_WAITS = (0, 20)            # a request waits for subtitles at most this long (ingest's own schedule runs for minutes)
USER_AGENT = "kb-distillery-capture/1"
_ID = re.compile(r"^[a-z0-9][a-z0-9-]{0,80}$")
_UNSAFE = re.compile(r"[^A-Za-z0-9._-]+")
_URL = re.compile(r"https?://[^\s)>\]\"']+")
_YOUTUBE = re.compile(r"^https?://(?:[\w-]+\.)?(?:youtube\.com|youtu\.be)/", re.I)
_V4_INSIDE_V6 = tuple(ipaddress.ip_network(n) for n in ("64:ff9b::/96", "64:ff9b:1::/48", "2002::/16"))
_LOCK = threading.RLock()


class DraftError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


# ---------- flag, folders, ids ----------

def enabled() -> bool:
    from kb_distillery.services.pages import _flag_on
    return bool(_flag_on(FLAG))


def _require(write: bool = False) -> None:
    if not enabled():                 # a dark feature serves nothing
        raise DraftError(404, "not found")
    if write and os.environ.get(kbconfig.READ_ONLY_ENV) == "1":
        raise DraftError(405, kbconfig.READ_ONLY_MESSAGE)


def space_dir() -> str:
    return os.path.join(kbconfig.bases_dir(), DIR_NAME)


def _checked(value: str, what: str) -> str:
    if not isinstance(value, str) or not _ID.fullmatch(value):       # fullmatch: `$` alone lets a trailing newline through
        raise DraftError(404, f"no {what} {value!r}")
    return value


def _dir(draft_id: str) -> str:
    return os.path.join(space_dir(), _checked(draft_id, "draft"))


def _now() -> str:
    return datetime.datetime.now().isoformat(timespec="seconds")


def _kebab(text: str, n: int = 48) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")[:n].strip("-")


def clean_name(name: str) -> str:
    """A safe file name: its base name, odd characters as `-`, no leading dot, extension lower-cased."""
    base = os.path.basename((name or "").replace("\\", "/"))
    stem, ext = os.path.splitext(base)
    stem = _UNSAFE.sub("-", stem).strip("-.")[:120] or "untitled"
    return stem + _UNSAFE.sub("", ext).lower()[:16]


# ---------- draft.json ----------

def _load(draft_id: str) -> dict:
    path = os.path.join(_dir(draft_id), META)
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except FileNotFoundError:
        raise DraftError(404, f"no draft {draft_id!r}") from None
    except (OSError, ValueError) as e:
        raise DraftError(409, f"draft {draft_id!r} cannot be read: {e}") from None
    data.setdefault("items", [])
    data.setdefault("promoted", [])
    return data


def _save(draft: dict) -> dict:
    draft["updated"] = _now()
    folder = _dir(draft["id"])
    fd, tmp = tempfile.mkstemp(dir=folder, prefix=META, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(draft, f, indent=2, ensure_ascii=False)
            f.write("\n")
        os.replace(tmp, os.path.join(folder, META))
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise
    return draft


def _summary(draft: dict) -> dict:
    return {"id": draft["id"], "title": draft["title"], "created": draft["created"], "updated": draft["updated"],
            "items": len(draft["items"]), "promoted": [p["kb"] for p in draft["promoted"]]}


def _item(draft: dict, item_id: str) -> dict:
    _checked(item_id, "item")
    for it in draft["items"]:
        if it["id"] == item_id:
            return it
    raise DraftError(404, f"no item {item_id!r} in draft {draft['id']!r}")


def _item_dir(draft_id: str, item_id: str) -> str:
    return os.path.join(_dir(draft_id), "items", _checked(item_id, "item"))


# ---------- drafts ----------

def list_drafts() -> dict:
    _require()
    rows = []
    root = space_dir()
    for name in sorted(os.listdir(root)) if os.path.isdir(root) else []:
        if _ID.match(name) and os.path.isfile(os.path.join(root, name, META)):
            with contextlib.suppress(DraftError):
                rows.append(_summary(_load(name)))
    rows.sort(key=lambda r: r["updated"], reverse=True)
    return {"dir": root, "drafts": rows}


def create(title: str = "") -> dict:
    _require(write=True)
    title = (title or "").strip()[:120] or "Untitled draft"
    with _LOCK:
        os.makedirs(space_dir(), exist_ok=True)
        stem = f"{datetime.date.today():%Y%m%d}-{_kebab(title) or 'draft'}"
        draft_id = f"{stem}-{secrets.token_hex(2)}"
        os.makedirs(os.path.join(_dir(draft_id), "items"))
        now = _now()
        return _save({"id": draft_id, "title": title, "created": now, "updated": now, "items": [], "promoted": []})


def get(draft_id: str) -> dict:
    _require()
    return _load(draft_id)


def discard(draft_id: str) -> dict:
    """Delete the draft and everything captured in it. What was promoted stays in its knowledge base."""
    _require(write=True)
    with _LOCK:
        _load(draft_id)
        shutil.rmtree(_dir(draft_id))
    return list_drafts()


def _add_item(draft: dict, kind: str, name: str, data: bytes, **extra) -> dict:
    if len(draft["items"]) >= MAX_ITEMS:
        raise DraftError(409, f"a draft holds at most {MAX_ITEMS} items")
    draft["seq"] = int(draft.get("seq", len(draft["items"]))) + 1           # never reused, also after a removal
    item_id = f"i{draft['seq']:03d}-{secrets.token_hex(4)}"
    name = clean_name(name)
    folder = _item_dir(draft["id"], item_id)
    os.makedirs(folder)
    try:
        with open(os.path.join(folder, name), "wb") as f:
            f.write(data)
    except BaseException:                # no folder without its file
        shutil.rmtree(folder, ignore_errors=True)
        raise
    item = {"id": item_id, "kind": kind, "name": name, "size": len(data), "added": _now(), "url": "", "title": "",
            "links": [], "from_item": "", **extra}
    draft["items"].append(item)
    return item


def add_files(draft_id: str, files) -> dict:
    """Store `files` ([(name, bytes)]) in the draft as they are. An empty or oversized file is refused, the rest stay."""
    _require(write=True)
    refused, made = [], []
    with _LOCK:
        draft = _load(draft_id)
        try:
            for raw_name, data in files:
                if not data:
                    refused.append({"name": raw_name, "reason": "the file is empty"})
                elif len(data) > MAX_FILE_BYTES:
                    refused.append({"name": raw_name, "reason": f"larger than {MAX_FILE_BYTES >> 20} MB"})
                else:
                    made.append(_add_item(draft, "file", raw_name, data, title=raw_name or "")["id"])
            _save(draft)
        except BaseException:            # nothing half-added: the folders of this batch go with it
            for item_id in made:
                shutil.rmtree(_item_dir(draft_id, item_id), ignore_errors=True)
            raise
    return {"draft": draft, "refused": refused}


def remove_item(draft_id: str, item_id: str) -> dict:
    _require(write=True)
    with _LOCK:
        draft = _load(draft_id)
        item = _item(draft, item_id)
        shutil.rmtree(_item_dir(draft_id, item_id), ignore_errors=True)
        draft["items"].remove(item)
        for other in draft["items"]:
            for link in other["links"]:
                if link.get("item") == item_id:
                    link["item"] = ""
        return _save(draft)


# ---------- links of a description ----------

_PROMO = re.compile(
    r"\b(accelerator|course|courses|agency|hiring|we're hiring|join the team|join my|book a (free )?call|"
    r"work with me|connect with me|newsletter|subscribe|discount|% off|black friday|sponsor|affiliate|coupon|"
    r"free (toolkit|resources?|guide|app|template)|playbooks?|community|membership|patreon|merch)\b", re.I)
_SOCIAL = re.compile(r"^(?:www\.)?(linkedin\.com|twitter\.com|x\.com|instagram\.com|facebook\.com|tiktok\.com|"
                     r"threads\.net|discord\.gg|discord\.com|t\.me|patreon\.com)$", re.I)
_SOURCES_HEAD = re.compile(r"\b(links?|resources?|mentioned|sources?|references?|tools?|papers?|reading|citations?)\b", re.I)
_OTHER_HEAD = re.compile(r"\b(chapters?|timestamps?|about( me)?|connect|follow|work with|more free|socials?)\b", re.I)
_PICTO = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]+")     # pictographs are dropped from a label
_BULLET = re.compile(r"^\s*(?:[•\-*·▪►]|\d+[.)])\s+")
_STAMP_LINE = re.compile(r"^\s*\[?\(?(?:\d{1,2}:)?\d{1,2}:\d{2}\)?\]?")


def _unwrap(url: str) -> str:
    """A YouTube redirect link (`youtube.com/redirect?...&q=<target>`) as its target; anything else unchanged."""
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return url
    if parts.netloc.lower().endswith("youtube.com") and parts.path == "/redirect":
        target = urllib.parse.parse_qs(parts.query).get("q", [""])[0]
        if target.startswith(("http://", "https://")):
            return target
    return url


def _is_heading(line: str) -> bool:
    text = re.sub(r"[^\w\s&'/-]", " ", line).strip()
    return bool(text) and not _URL.search(line) and len(text) <= 60 and (text.upper() == text or line.rstrip().endswith(":"))


def classify_links(description: str, own_url: str = "") -> list[dict]:
    """Every link of a description, in order, each `{url, label, picked, why}`. No model: a link is ticked when it reads
    as a source of the content (a bullet under a heading such as "links mentioned", "resources" or "tools") and
    left unticked when it reads as promotion (courses, agency, hiring, social profiles, offers) or sits in a section
    about the author. Links back to the same video (chapter stamps) are dropped."""
    own = ""
    with contextlib.suppress(Exception):
        own = urllib.parse.parse_qs(urllib.parse.urlsplit(own_url).query).get("v", [""])[0]
    section, out, seen = "", [], set()
    for line in (description or "").splitlines():
        if _is_heading(line):
            section = "sources" if _SOURCES_HEAD.search(line) and not _OTHER_HEAD.search(line) else \
                "other" if _OTHER_HEAD.search(line) else "sources" if _SOURCES_HEAD.search(line) else ""
            continue
        for raw in _URL.findall(line):
            url = _unwrap(raw.rstrip(".,;:!?"))
            try:
                host = urllib.parse.urlsplit(url).netloc.lower()
            except ValueError:           # "http://[abc": a description is anyone's text, a broken link is skipped
                continue
            if url in seen or not host:
                continue
            if own and own in url and "youtu" in host:
                continue
            seen.add(url)
            label = _PICTO.sub("", _BULLET.sub("", line.replace(raw, "")))
            label = re.sub(r"\[\s*/[^\]]*\]\([^)]*\)", "", label)          # a "[/ handle](…)" stub left by a copied page
            label = re.sub(r"\s+", " ", label).strip(" \t→:–—-|") or host
            if _PROMO.search(line):
                picked, why = False, "reads as promotion"
            elif section == "sources":
                picked, why = True, "listed under links or resources"
            elif _SOCIAL.match(host):
                picked, why = False, "a profile page"
            elif section == "other" or _STAMP_LINE.match(line):
                picked, why = False, "in a section about the author or the chapters"
            elif _BULLET.match(line):
                picked, why = True, "a listed link"
            else:
                picked, why = False, "not in a list of sources"
            out.append({"url": url, "label": label[:160], "picked": picked, "why": why, "item": "", "error": ""})
    return out


# ---------- capture: video, page ----------

def resolve_public(url: str) -> tuple[str, str]:
    """(url, ip) for a plain http(s) address whose host resolves ONLY to public addresses; DraftError 422 otherwise.
    `ip` is the address the fetch must connect to: the name is resolved here once and never again, so a host cannot
    answer a public address to the check and a private one to the connection."""
    url = (url or "").strip()
    try:
        parts = urllib.parse.urlsplit(url)
        port = parts.port
    except ValueError:
        raise DraftError(422, "not a web address") from None
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password:
        raise DraftError(422, "give a plain http or https address")
    try:
        infos = socket.getaddrinfo(parts.hostname, port or (443 if parts.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except OSError:
        raise DraftError(422, f"{parts.hostname} cannot be found") from None
    ips = []
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        ip = getattr(ip, "ipv4_mapped", None) or ip
        # loopback, private, link-local, carrier-grade NAT, reserved, multicast: all out; so are the IPv6 ranges that
        # carry an IPv4 address inside (NAT64, 6to4), which a translating network would deliver to that inner address
        if not ip.is_global or any(ip in net_ for net_ in _V4_INSIDE_V6):
            raise DraftError(422, f"{parts.hostname} is not a public address")
        ips.append(str(ip))
    if not ips:
        raise DraftError(422, f"{parts.hostname} cannot be found")
    return url, ips[0]


def check_url(url: str) -> str:
    """`url` when it is a plain http(s) address of a public host; DraftError 422 otherwise (this machine and private
    networks are never fetched, whatever a page or a description links to)."""
    return resolve_public(url)[0]


def is_video(url: str) -> bool:
    return bool(_YOUTUBE.match(url or ""))


def fetch_video(url: str) -> dict:
    """`{title, name, data, links, meta}` of a YouTube video: its transcript as Markdown and the links of its description.
    Subtitles only: the video itself is never downloaded."""
    import yt_dlp

    from kb_distillery.ingest.sources.youtube import fetch as yt
    from kb_distillery.ingest.sources.youtube import transcript
    try:
        vid = yt.video_id(url)
    except ValueError as e:
        raise DraftError(422, str(e)) from None
    with tempfile.TemporaryDirectory(prefix="kb-draft-video-") as folder:
        try:
            with yt_dlp.YoutubeDL({**yt._base_opts(folder), "skip_download": True}) as ydl:
                info = ydl.sanitize_info(ydl.extract_info(f"https://www.youtube.com/watch?v={vid}", download=False))
        except Exception as e:      # noqa: BLE001 — yt-dlp raises its own family; the message is what the user needs
            raise DraftError(502, f"the video could not be read: {str(e)[:300]}") from None
        cues, kind = [], None
        try:
            yt.fetch_subs(vid, info, folder, waits=SUB_WAITS)
            path, kind = yt.pick_subs(folder, vid, info)
            if path:
                with open(path, encoding="utf-8") as f:
                    cues = transcript.parse_vtt(f.read(), auto=kind == "auto")
        except Exception:            # noqa: BLE001 — no subtitles yet: the description and its links are still worth keeping
            cues = []
    page = info.get("webpage_url") or f"https://www.youtube.com/watch?v={vid}"
    title = info.get("title") or vid
    lines = [f"# {title}", "", f"- URL: {page}"]
    if info.get("channel") or info.get("uploader"):
        lines.append(f"- Channel: {info.get('channel') or info.get('uploader')}")
    if info.get("upload_date"):
        d = str(info["upload_date"])
        lines.append(f"- Published: {d[:4]}-{d[4:6]}-{d[6:8]}" if len(d) == 8 else f"- Published: {d}")
    lines += [f"- Captured: {datetime.date.today().isoformat()}",
              f"- Transcript: {kind + ' captions' if cues else 'none available'}", ""]
    if info.get("description"):
        lines += ["## Description", "", info["description"].strip(), ""]
    lines += ["## Transcript", ""]
    if cues:
        chapter = None
        for sec in transcript.sections(cues, info.get("chapters"), info.get("duration")):
            if sec["chapter"] and sec["chapter"] != chapter:
                chapter = sec["chapter"]
                lines += [f"### {chapter}", ""]
            lines += [f"[{transcript.ts(sec['start'])}] {sec['text']}", ""]
    else:
        lines += ["No subtitle track could be downloaded for this video.", ""]
    return {"title": title, "name": f"{_kebab(title) or 'video'}-{vid}.md", "data": "\n".join(lines).encode("utf-8"),
            "links": classify_links(info.get("description") or "", page),
            "meta": {"channel": info.get("channel") or info.get("uploader") or "", "transcript": bool(cues)}}


_TITLE = re.compile(r"<title[^>]*>(.*?)</title>", re.I | re.S)


class _PinnedHTTP(http.client.HTTPConnection):
    """Connects to `pinned` (an address already checked), whatever the host name resolves to now."""

    def __init__(self, host, pinned, **kwargs):
        super().__init__(host, **kwargs)
        self._pinned = pinned

    def connect(self):
        self.sock = socket.create_connection((self._pinned, self.port), self.timeout)


class _PinnedHTTPS(http.client.HTTPSConnection):
    """The same over TLS: the certificate and SNI are still the host name's."""

    def __init__(self, host, pinned, context, **kwargs):
        super().__init__(host, context=context, **kwargs)
        self._pinned, self._ctx = pinned, context

    def connect(self):
        sock = socket.create_connection((self._pinned, self.port), self.timeout)
        # the socket is on the connection before the handshake, so the deadline can hang up a handshake that drips too
        self.sock = self._ctx.wrap_socket(sock, server_hostname=self.host, do_handshake_on_connect=False)
        self.sock.do_handshake()


def _hang_up(conn) -> None:
    """End `conn`'s socket from another thread: the read it is blocked in returns at once. The plain socket call is
    used on purpose (it leaves a TLS socket's own state alone)."""
    sock = conn.sock
    if sock is not None:
        with contextlib.suppress(OSError):
            socket.socket.shutdown(sock, socket.SHUT_RDWR)


def _get(url: str, ip: str, deadline: float) -> tuple[int, dict, bytes]:
    """One GET of `url` on the checked address `ip` -> (status, lower-cased headers, body up to MAX_PAGE_BYTES + 1).
    No proxy is used (a proxy would connect wherever it likes). Raises OSError / http.client.HTTPException.
    `deadline` holds for the whole exchange: a timer hangs up at that moment, because a socket timeout alone only
    bounds one read and a server that sends a byte now and then (headers, handshake or body) never trips it."""
    parts = urllib.parse.urlsplit(url)
    left = max(1.0, min(FETCH_TIMEOUT, deadline - time.monotonic()))
    if parts.scheme == "https":
        conn = _PinnedHTTPS(parts.hostname, ip, net.ssl_context(), port=parts.port or 443, timeout=left)
    else:
        conn = _PinnedHTTP(parts.hostname, ip, port=parts.port or 80, timeout=left)
    watchdog = threading.Timer(max(0.0, deadline - time.monotonic()), _hang_up, args=(conn,))
    watchdog.daemon = True
    watchdog.start()
    try:
        conn.connect()
        if time.monotonic() > deadline:
            raise TimeoutError("the page took too long")
        conn.request("GET", (parts.path or "/") + (f"?{parts.query}" if parts.query else ""),
                     headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/pdf;q=0.9,*/*;q=0.5",
                              "Accept-Encoding": "identity"})
        resp = conn.getresponse()
        headers = {k.lower(): v for k, v in resp.getheaders()}
        chunks, size = [], 0
        while size <= MAX_PAGE_BYTES:
            chunk = resp.read1(min(65536, MAX_PAGE_BYTES + 1 - size))      # read1: at most one socket read, then look up
            if time.monotonic() > deadline:        # also after a hang-up: what came so far is not the whole page
                raise TimeoutError("the page took too long")
            if not chunk:
                if resp.length:                    # the server announced more than it sent: not the whole page either
                    raise http.client.IncompleteRead(b"", resp.length)
                break
            chunks.append(chunk)
            size += len(chunk)
        return resp.status, headers, b"".join(chunks)
    finally:
        watchdog.cancel()
        conn.close()


def fetch_page(url: str) -> dict:
    """`{title, name, data, links, meta}` of a web page saved as it is (.html) or of a PDF (.pdf). Its own links are not
    listed: capture goes one level deep. Every hop of a redirect is checked and pinned like the first address."""
    deadline = time.monotonic() + FETCH_DEADLINE
    for _hop in range(MAX_REDIRECTS + 1):
        url, ip = resolve_public(url)
        try:
            status, headers, data = _get(url, ip, deadline)
        except Exception as e:       # noqa: BLE001 — socket, TLS and protocol errors all mean "could not be fetched"
            raise DraftError(502, f"the page could not be fetched: {str(e)[:200]}") from None
        if status in (301, 302, 303, 307, 308) and headers.get("location"):
            url = urllib.parse.urljoin(url, headers["location"])
            continue
        break
    else:
        raise DraftError(502, "the page redirects too many times")
    if not 200 <= status < 300:          # an error, or a 3xx that names no place to go: neither is the page
        raise DraftError(502, f"the page answered {status}")
    if len(data) > MAX_PAGE_BYTES:
        raise DraftError(413, f"the page is larger than {MAX_PAGE_BYTES >> 20} MB")
    encoding = (headers.get("content-encoding") or "identity").strip().lower()
    if encoding in ("gzip", "x-gzip"):   # sent compressed although identity was asked for: unpacked, under the same cap
        packed, data = data, b""
        try:
            while packed and len(data) <= MAX_PAGE_BYTES:              # a gzip body may be several members in a row
                unpack = zlib.decompressobj(16 + zlib.MAX_WBITS)
                data += unpack.decompress(packed, MAX_PAGE_BYTES + 1 - len(data))
                if len(data) <= MAX_PAGE_BYTES and not unpack.eof:     # cut short: half a page is not the page
                    raise zlib.error("truncated")
                packed = unpack.unused_data
        except zlib.error:
            raise DraftError(502, "the page could not be read: its compression is broken or cut short") from None
        if len(data) > MAX_PAGE_BYTES:
            raise DraftError(413, f"the page is larger than {MAX_PAGE_BYTES >> 20} MB")
    elif encoding != "identity":
        raise DraftError(502, f"the page came packed as {encoding[:40]}, which is not read")
    if not data:
        raise DraftError(502, "the page is empty")
    ctype = (headers.get("content-type") or "").split(";")[0].strip().lower()
    parts = urllib.parse.urlsplit(url)
    stem = _kebab(f"{parts.netloc}-{parts.path}") or "page"
    if ctype == "application/pdf" or data[:5] == b"%PDF-":
        return {"title": os.path.basename(parts.path) or parts.netloc, "name": stem + ".pdf", "data": data, "links": [], "meta": {}}
    if ctype not in ("text/html", "application/xhtml+xml", ""):
        raise DraftError(422, f"this address gives {ctype}, not a page or a PDF")
    m = _TITLE.search(data[:200_000].decode("utf-8", "replace"))
    title = html.unescape(re.sub(r"\s+", " ", m.group(1)).strip())[:200] if m else parts.netloc
    return {"title": title, "name": (_kebab(title) or stem) + ".html", "data": data, "links": [], "meta": {}}


def _capture(url: str) -> tuple[str, dict]:
    url = (url or "").strip()
    if is_video(url):
        return "video", fetch_video(url)
    return "page", fetch_page(url)


def add_url(draft_id: str, url: str) -> dict:
    """Capture `url` into the draft: a video as its transcript and ticked links, a page or a PDF as it is."""
    _require(write=True)
    _load(draft_id)                                  # 404 before any network call
    kind, got = _capture(url)
    with _LOCK:
        draft = _load(draft_id)
        _add_item(draft, kind, got["name"], got["data"], url=url.strip(), title=got["title"], links=got["links"],
                  meta=got.get("meta", {}))
        return _save(draft)


def set_links(draft_id: str, item_id: str, picked: list[str]) -> dict:
    """Tick exactly the links in `picked` (by url) on one item."""
    _require(write=True)
    want = set(picked or [])
    with _LOCK:
        draft = _load(draft_id)
        for link in _item(draft, item_id)["links"]:
            link["picked"] = link["url"] in want
        return _save(draft)


def fetch_links(draft_id: str, item_id: str) -> dict:
    """Fetch every ticked link of an item that is not in the draft yet, each as its own item. A link that fails keeps
    its tick and says why; the others still land."""
    _require(write=True)
    todo = [l["url"] for l in _item(_load(draft_id), item_id)["links"] if l["picked"] and not l.get("item")]
    todo = todo[:MAX_LINKS_PER_FETCH]
    got = {}
    for url in todo:
        try:
            got[url] = _capture(url)
        except DraftError as e:
            got[url] = e
        except Exception as e:           # noqa: BLE001 — one odd link must not lose the pages already fetched
            got[url] = DraftError(502, f"the link could not be captured: {str(e)[:200]}")
    with _LOCK:
        draft = _load(draft_id)
        item = _item(draft, item_id)
        for link in item["links"]:
            res = got.get(link["url"])
            if res is None or link.get("item"):
                continue
            if isinstance(res, DraftError):
                link["error"] = res.message
                continue
            kind, page = res
            try:
                new = _add_item(draft, kind, page["name"], page["data"], url=link["url"], title=page["title"],
                                from_item=item_id, meta=page.get("meta", {}))     # one level: its own links are not kept
            except DraftError as e:
                link["error"] = e.message
                continue
            link["item"], link["error"] = new["id"], ""
        return _save(draft)


# ---------- promote ----------

def _files_of(draft: dict, item_ids: list[str] | None) -> list[tuple[str, str]]:
    """[(item id, path)] of the chosen items (all when `item_ids` is empty), in draft order."""
    chosen = [_item(draft, i)["id"] for i in item_ids] if item_ids else [it["id"] for it in draft["items"]]
    out = []
    for it in draft["items"]:
        if it["id"] in chosen:
            path = os.path.join(_item_dir(draft["id"], it["id"]), it["name"])
            if not os.path.isfile(path):
                raise DraftError(409, f"the file of {it['name']} is missing from the draft")
            out.append((it["id"], path))
    return out


def _read(pairs) -> list[tuple[str, bytes]]:
    files = []
    for _item_id, path in pairs:
        with open(path, "rb") as f:
            files.append((os.path.basename(path), f.read()))
    return files


def _promote_here(pairs) -> dict:
    from kb_distillery.services import inbox_add
    try:
        return inbox_add.add_files(_read(pairs))
    except inbox_add.SourceError as e:
        raise DraftError(e.status, e.message) from None


def _promote_in_child(kb_id: str, pairs) -> dict:
    """Run `add_files` in a process started on `kb_id`: its paths, types and git repo are that knowledge base's."""
    env = {**os.environ, "KB_SHARE_AUTODEPLOY": "0"}
    for k in ("KB", "KB_ROOT"):
        env.pop(k, None)
    cmd = [sys.executable, "-m", "kb_distillery.services.draft_space", "--kb", kb_id, "add-to-inbox", *[p for _i, p in pairs]]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=PROMOTE_TIMEOUT, env=env, check=False)
    except subprocess.TimeoutExpired:
        raise DraftError(504, f"{kb_id} did not answer within {PROMOTE_TIMEOUT // 60} minutes") from None
    last = (out.stdout.strip().splitlines() or [""])[-1]
    try:
        answer = json.loads(last)
    except ValueError:
        tail = (out.stderr.strip().splitlines() or ["no output"])[-1]
        raise DraftError(502, f"{kb_id} could not take the files: {tail[:300]}") from None
    if "error" in answer:
        raise DraftError(int(answer.get("status", 409)), str(answer["error"]))
    return answer


def promote(draft_id: str, kb_id: str, item_ids: list[str] | None = None) -> dict:
    """Hand the draft's files (or only `item_ids`) to the inbox of knowledge base `kb_id`: one `kb(catalog)` step there.
    The draft is kept, and remembers where it went. -> `{draft, kb, files, commit, version}`."""
    _require(write=True)
    known = kbconfig.discover()
    if kb_id not in known:
        raise DraftError(404, f"no knowledge base {kb_id!r} in {kbconfig.bases_dir()}")
    if kbconfig.is_read_only(known[kb_id]):
        raise DraftError(409, f"{kb_id} is read-only: pick another knowledge base")
    draft = _load(draft_id)
    pairs = _files_of(draft, item_ids)
    if not pairs:
        raise DraftError(422, "the draft is empty: add a file or an address first")
    here = bool(paths.KB) and os.path.realpath(paths.KB.root) == os.path.realpath(known[kb_id])
    result = _promote_here(pairs) if here else _promote_in_child(kb_id, pairs)
    with _LOCK:
        draft = _load(draft_id)
        by_name = {}
        answered = result.get("files", [])
        if len(answered) == len(pairs):      # inbox_add answers one row per file, in the order sent
            for (item_id, _path), res in zip(pairs, answered, strict=True):
                by_name[item_id] = res
        for it in draft["items"]:
            res = by_name.get(it["id"])
            if res and res.get("status") in ("added", "duplicate"):
                it.setdefault("promoted_to", [])
                if kb_id not in it["promoted_to"]:
                    it["promoted_to"].append(kb_id)
        draft["promoted"].append({"kb": kb_id, "at": _now(), "commit": result.get("commit"),
                                  "version": result.get("version"), "files": result.get("files", [])})
        _save(draft)
    return {"draft": draft, "kb": kb_id, "files": result.get("files", []), "commit": result.get("commit"),
            "version": result.get("version")}


# ---------- preview: what would these items change? ----------

def preview(draft_id: str, item_ids: list[str] | None = None, tier: str | None = None, backend: str | None = None) -> dict:
    """Start one ingest job per chosen item (all when `item_ids` is empty) in the active knowledge base.
    -> `{draft, kb, jobs: [{item, name, job_id}], refused: [{name, reason}]}`; each job ends as a proposal."""
    from kb_distillery.services import ingest_ui
    from kb_distillery.services.pages import _flag_on
    _require(write=True)
    if not _flag_on(PREVIEW_FLAG):
        raise DraftError(404, "not found")
    if not paths.KB:
        raise DraftError(409, "this app has no knowledge base to preview in")
    if kbconfig.is_read_only(paths.KB.root):
        raise DraftError(409, f"{paths.KB.id} is read-only: switch to another knowledge base to preview there")
    try:
        ingest_ui._prepare(tier, None, backend or None, None)          # a bad tier or backend refuses the whole run
    except ingest_ui.IngestError as e:
        raise DraftError(e.status, e.message) from None
    draft = _load(draft_id)
    pairs = _files_of(draft, item_ids)
    if not pairs:
        raise DraftError(422, "the draft is empty: add a file or an address first")
    jobs, refused = [], []
    try:
        for item_id, path in pairs:
            name = os.path.basename(path)
            with open(path, "rb") as f:
                data = f.read()
            try:
                job = ingest_ui.start_file(name, data, tier=tier, backend=backend or None)
            except ingest_ui.IngestError as e:
                refused.append({"name": name, "reason": e.message})
                continue
            jobs.append({"item": item_id, "name": name, "job_id": job["job_id"]})
    finally:                             # a job that started is on its item, also when a later one blew up
        if jobs:
            # a draft or an item removed meanwhile has nowhere to note it: that must not hide the jobs or the first error
            with contextlib.suppress(DraftError), _LOCK:
                noted = _load(draft_id)
                for job in jobs:
                    _item(noted, job["item"]).setdefault("previews", []).append(
                        {"kb": paths.KB.id, "job_id": job["job_id"], "at": _now()})
                draft = _save(noted)
    return {"draft": draft, "kb": paths.KB.id, "jobs": jobs, "refused": refused}


def _child_main(argv) -> int:
    """`python -m kb_distillery.services.draft_space --kb <id> add-to-inbox <file>...` (the `--kb` is read by
    `kb_distillery.config.kb` when the process starts). Prints one JSON line: the `add_files` result, or `{error, status}`."""
    if len(argv) < 2 or argv[0] != "add-to-inbox":
        print(json.dumps({"error": "usage: --kb <id> add-to-inbox <file>...", "status": 400}))
        return 2
    from kb_distillery.services import inbox_add
    try:
        files = []
        for path in argv[1:]:
            with open(path, "rb") as f:
                files.append((os.path.basename(path), f.read()))
        with contextlib.redirect_stdout(sys.stderr):
            result = inbox_add.add_files(files)
    except inbox_add.SourceError as e:
        print(json.dumps({"error": e.message, "status": e.status}))
        return 1
    except Exception as e:           # noqa: BLE001 — the parent needs one line, whatever failed
        print(json.dumps({"error": f"{type(e).__name__}: {e}", "status": 500}))
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(_child_main(sys.argv[1:]))
