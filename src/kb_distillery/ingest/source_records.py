"""Shared source records: one JSON file per paper, outside any single knowledge base. 0 LLM.

A record is keyed by a canonical id (`arxiv:<id>` or `doi:<doi>`) and harvested from four free
APIs (arXiv, OpenAlex, Semantic Scholar, Hugging Face Papers). It lives in a cache directory so
several knowledge bases can share it (`$KB_SOURCES_DIR`, else `${XDG_CACHE_HOME:-~/.cache}/kb-distillery/sources/`).
Records are refetchable, so losing the directory only costs time.

  python -m kb_distillery.ingest.source_records fetch <id> [<id> ...] [--refresh] [--only arxiv,openalex,s2,hf]
  python -m kb_distillery.ingest.source_records fetch --kb       (every wiki page with `source: arxiv:..|doi:..`)
  python -m kb_distillery.ingest.source_records show <id>

A source that fails leaves the other fields intact and its `fetched` stamp unset, so a later run
retries it. Fields a source does not give are omitted, never guessed.
"""
import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

from kb_distillery.ingest import arxiv_meta

SOURCES = ("arxiv", "openalex", "s2", "hf")
USER_AGENT = "kb-distillery"
TIMEOUT_S = 30
RETRIES = 3
RETRY_CODES = {429, 500, 502, 503, 504}
PAUSE_S = {"openalex": 0.2, "s2": 1.5, "hf": 0.3}   # between calls to the same host
HF_CAP = 5                                          # linked models / datasets kept
ATOM = {"a": "http://www.w3.org/2005/Atom"}
ARXIV_NS = {"x": "http://arxiv.org/schemas/atom"}

SLEEP = time.sleep       # patched by tests
OPENER = None            # patched by tests: callable(req, timeout=) -> context manager with .read()
_last = {}

NEW_ARXIV = r"\d{4}\.\d{4,5}"
OLD_ARXIV = r"[a-z\-]+(?:\.[A-Z]{2})?/\d{7}"
ARXIV_ID = re.compile(rf"^({NEW_ARXIV}|{OLD_ARXIV})(?:v\d+)?$", re.I)
ARXIV_URL = re.compile(rf"arxiv\.org/(?:abs|pdf)/({NEW_ARXIV}|{OLD_ARXIV})(?:v\d+)?(?:\.pdf)?/?(?:[?#].*)?$", re.I)
DOI = re.compile(r"(10\.\d{4,9}/[^\s\"'<>]+)")
ARXIV_DOI = re.compile(rf"^10\.48550/arxiv\.({NEW_ARXIV}|{OLD_ARXIV})$", re.I)


class SourceDown(RuntimeError):
    """A source did not answer (network, 5xx, rate limit). Its stamp stays unset."""


class NotFound(RuntimeError):
    """The source answered 404: it has no entry for this paper."""


# ---------------------------------------------------------------- ids and store

def _arxiv_case(aid):
    """Old-style ids keep a lower-case archive and an upper-case subject class (`math.GT/0309136`)."""
    arch, sep, num = aid.partition("/")
    if not sep:
        return aid
    head, dot, cls = arch.partition(".")
    return head.lower() + dot + cls.upper() + "/" + num


def canonical_id(text):
    """`arxiv:<id>` or `doi:<doi>` from an id, `arXiv:2603.20617v2`, an arXiv abs/pdf URL, a DOI or a
    doi.org URL. The version suffix is dropped; DOIs are lower-cased. None when nothing matches."""
    s = (text or "").strip()
    if not s:
        return None
    s = re.sub(r"^arxiv:\s*", "", s, flags=re.I)
    m = ARXIV_ID.match(s) or ARXIV_URL.search(s)
    if m:
        return "arxiv:" + _arxiv_case(m.group(1))
    body = re.sub(r"^doi:\s*", "", s, flags=re.I)
    body = re.sub(r"^https?://(?:dx\.)?doi\.org/", "", body, flags=re.I)
    m = DOI.match(body)
    if m:
        doi = urllib.parse.unquote(m.group(1)).rstrip(".,;")
        while doi.endswith(")") and doi.count(")") > doi.count("("):
            doi = doi[:-1]
        a = ARXIV_DOI.match(doi)
        if a:
            return "arxiv:" + _arxiv_case(a.group(1))
        return f"doi:{doi.lower()}"
    return None


def sources_dir():
    d = os.environ.get("KB_SOURCES_DIR")
    if d:
        return d
    cache = os.environ.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache")
    return os.path.join(cache, "kb-distillery", "sources")


def record_path(id):
    cid = canonical_id(id) or id
    base = cid.replace(":", "_")
    safe = re.sub(r"[^A-Za-z0-9._-]", "_", base)
    if safe != base:    # a lossy rename must not make two ids share a file
        safe += "-" + hashlib.sha1(cid.encode()).hexdigest()[:8]
    return os.path.join(sources_dir(), safe + ".json")


def load(id):
    try:
        with open(record_path(id), encoding="utf-8") as f:
            rec = json.load(f)
    except (OSError, ValueError):
        return None
    return rec if isinstance(rec, dict) else None


def save(rec):
    path = record_path(rec["id"])
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(rec, f, ensure_ascii=False, indent=2, sort_keys=True)
    os.replace(tmp, path)


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _today():
    return datetime.now(timezone.utc).date().isoformat()


# ---------------------------------------------------------------- http

def _pause(source):
    gap = PAUSE_S.get(source, 0)
    wait = _last.get(source, 0.0) + gap - time.monotonic()
    if wait > 0:
        SLEEP(wait)
    _last[source] = time.monotonic()


def _get_json(source, url):
    """One polite GET returning parsed JSON; 404 -> NotFound; 429/5xx retried, then SourceDown."""
    opener = OPENER or urllib.request.urlopen
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    last = None
    for attempt in range(1, RETRIES + 1):
        _pause(source)
        try:
            with opener(req, timeout=TIMEOUT_S) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise NotFound(url) from e
            if e.code not in RETRY_CODES:
                raise SourceDown(f"HTTP {e.code}") from e
            last = f"HTTP {e.code}"
            try:
                delay = float(e.headers.get("Retry-After", "")) if e.headers else 0
            except (TypeError, ValueError):
                delay = 0
            delay = min(delay or 5.0 * attempt, 60.0)
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            last, delay = str(e), 5.0 * attempt
        except ValueError as e:
            raise SourceDown(f"bad JSON: {e}") from e
        if attempt < RETRIES:
            SLEEP(delay)
    raise SourceDown(last or "unreachable")


# ---------------------------------------------------------------- parsers (each returns only what the source gave)

def _clean(s):
    return re.sub(r"\s+", " ", s or "").strip()


def parse_arxiv(xml_bytes):
    """{arxiv_id: fields} from an arXiv Atom feed."""
    out = {}
    for entry in ET.fromstring(xml_bytes).findall("a:entry", ATOM):
        m = arxiv_meta.ENTRY_ID.search(_clean(entry.findtext("a:id", default="", namespaces=ATOM)))
        title = _clean(entry.findtext("a:title", default="", namespaces=ATOM))
        if not m or not title or title.lower() == "error":
            continue
        f = {"title": title}
        if m.group(2):
            f["versions"] = int(m.group(2)[1:])
        names = [_clean(a.findtext("a:name", default="", namespaces=ATOM)) for a in entry.findall("a:author", ATOM)]
        names = [n for n in names if n]
        if names:
            f["authors"] = [{"name": n} for n in names]
        for key, tag in (("published", "published"), ("updated", "updated")):
            v = entry.findtext(f"a:{tag}", default="", namespaces=ATOM)[:10]
            if v:
                f[key] = v
        cats = [c.get("term") for c in entry.findall("a:category", ATOM) if c.get("term")]
        if cats:
            f["categories"] = cats
        prim = entry.find("x:primary_category", ARXIV_NS)
        if prim is not None and prim.get("term"):
            f["primary_category"] = prim.get("term")
        for key, tag in (("comment", "comment"), ("journal_ref", "journal_ref"), ("doi", "doi")):
            v = _clean(entry.findtext(f"x:{tag}", default="", namespaces=ARXIV_NS))
            if v:
                f[key] = v.lower() if key == "doi" else v
        for link in entry.findall("a:link", ATOM):
            if link.get("rel") == "license" and link.get("href"):
                f["license"] = link.get("href")
        out[m.group(1)] = f
    return out


def _short(url, prefix):
    return url[len(prefix):] if url and url.startswith(prefix) else url


def parse_openalex(w):
    f = {}
    if w.get("title") or w.get("display_name"):
        f["title"] = _clean(w.get("title") or w.get("display_name"))
    doi = _short(w.get("doi"), "https://doi.org/")
    if doi and not ARXIV_DOI.match(doi.lower()):
        f["doi"] = doi.lower()
    if w.get("publication_date"):
        f["published"] = w["publication_date"]
    authors = []
    for au in w.get("authorships") or []:
        a = au.get("author") or {}
        if not a.get("display_name"):
            continue
        rec = {"name": a["display_name"]}
        if a.get("id"):
            rec["openalex"] = _short(a["id"], "https://openalex.org/")
        if a.get("orcid"):
            rec["orcid"] = _short(a["orcid"], "https://orcid.org/")
        insts = []
        for i in au.get("institutions") or []:
            if not i.get("display_name"):
                continue
            inst = {"name": i["display_name"]}
            if i.get("id"):
                inst["openalex"] = _short(i["id"], "https://openalex.org/")
            if i.get("ror"):
                inst["ror"] = _short(i["ror"], "https://ror.org/")
            if i.get("country_code"):
                inst["country"] = i["country_code"]
            insts.append(inst)
        if insts:
            rec["institutions"] = insts
        authors.append(rec)
    if authors:
        f["authors"] = authors
    loc = w.get("primary_location") or {}
    venue = (loc.get("source") or {}).get("display_name")
    if venue:
        f["venue"] = venue
    lic = loc.get("license") or (w.get("best_oa_location") or {}).get("license")
    if lic:
        f["license"] = lic
    if w.get("cited_by_count") is not None:
        f["citations"] = {"count": w["cited_by_count"]}
    return f


def parse_s2(p):
    f = {}
    if p.get("venue"):
        f["venue"] = p["venue"]
    if p.get("citationCount") is not None:
        c = {"count": p["citationCount"]}
        if p.get("influentialCitationCount") is not None:
            c["influential"] = p["influentialCitationCount"]
        f["citations"] = c
    if p.get("references") is not None:
        arx, dois = [], []
        for r in p["references"] or []:
            ext = (r or {}).get("externalIds") or {}
            c = canonical_id("arxiv:" + ext["ArXiv"]) if ext.get("ArXiv") else None
            d = canonical_id("doi:" + ext["DOI"]) if ext.get("DOI") else None
            for x in (c, d):    # a DOI 10.48550/arXiv.<id> is the arXiv paper
                if x and x.startswith("arxiv:"):
                    arx.append(x[6:])
                elif x:
                    dois.append(x[4:])
        f["references"] = {"arxiv": sorted(set(arx)), "doi": sorted(set(dois))}
    return f


def parse_hf(paper, models, datasets):
    f = {}
    code = []
    for key in ("githubRepo", "projectPage"):
        if (paper or {}).get(key):
            code.append(paper[key])
    if code:
        f["code"] = code
    ms = [m.get("id") or m.get("modelId") for m in models or [] if isinstance(m, dict)]
    ds = [d.get("id") for d in datasets or [] if isinstance(d, dict)]
    if [m for m in ms if m]:
        f["models"] = [m for m in ms if m][:HF_CAP]
    if [d for d in ds if d]:
        f["datasets"] = [d for d in ds if d][:HF_CAP]
    return f


# ---------------------------------------------------------------- merge

def merge(rec, source, fields):
    """Fold one source's fields into the record and stamp it. A field a source did not give keeps its
    old value. Authors with OpenAlex ids are never replaced by arXiv's bare names; Semantic Scholar's
    citation counts win over OpenAlex's."""
    rec = dict(rec)
    for k, v in fields.items():
        if k == "authors" and source == "arxiv" and any("openalex" in a for a in rec.get("authors", [])):
            continue
        if k == "citations":
            if source == "openalex" and "s2" in rec.get("fetched", {}):
                continue
            v = {**v, "as_of": _today()}
        if k == "title" and source != "arxiv" and rec.get("title") and "arxiv" in rec.get("fetched", {}):
            continue
        rec[k] = v
    rec["fetched"] = {**rec.get("fetched", {}), source: _now()}
    return rec


def _new_record(cid):
    kind, _, val = cid.partition(":")
    return {"id": cid, kind: val}


# ---------------------------------------------------------------- fetchers

def _fetch_arxiv_batch(arxiv_ids):
    """{id: fields} for a chunk, via the throttled arXiv client."""
    url = f"{arxiv_meta.API}?{urllib.parse.urlencode({'id_list': ','.join(arxiv_ids), 'max_results': len(arxiv_ids)})}"
    try:
        return parse_arxiv(arxiv_meta._get(url, OPENER))
    except arxiv_meta.ArxivUnavailable as e:
        raise SourceDown(str(e)) from e
    except ET.ParseError as e:
        raise SourceDown(f"bad XML: {e}") from e


def _fetch_openalex(cid):
    kind, _, val = cid.partition(":")
    doi = f"10.48550/arXiv.{val}" if kind == "arxiv" else val
    return parse_openalex(_get_json("openalex", f"https://api.openalex.org/works/doi:{urllib.parse.quote(doi, safe='/.:')}"))


def _fetch_s2(cid):
    kind, _, val = cid.partition(":")
    ref = f"arXiv:{val}" if kind == "arxiv" else f"DOI:{val}"
    base = f"https://api.semanticscholar.org/graph/v1/paper/{urllib.parse.quote(ref, safe=':/')}"
    p = _get_json("s2", f"{base}?fields=citationCount,influentialCitationCount,venue")
    refs, offset = [], 0
    while True:     # the nested `references` field is capped at 100, the references endpoint pages
        try:
            page = _get_json("s2", f"{base}/references?fields=externalIds&limit=1000&offset={offset}")
        except NotFound:
            break
        refs += [d.get("citedPaper") or {} for d in page.get("data") or []]
        if page.get("next") is None or not page.get("data") or page["next"] <= offset:
            break
        offset = page["next"]
    p["references"] = refs
    return parse_s2(p)


def _fetch_hf(arxiv_id):
    try:
        paper = _get_json("hf", f"https://huggingface.co/api/papers/{arxiv_id}")
    except NotFound:
        paper = {}
    lists = []
    for kind in ("models", "datasets"):
        try:
            lists.append(_get_json("hf", f"https://huggingface.co/api/{kind}?filter=arxiv:{arxiv_id}&limit={HF_CAP}"))
        except NotFound:
            lists.append([])
    return parse_hf(paper, *lists)


def fetch(ids, refresh=False, only=None):
    """Harvest and store records. Returns {id: {"ok": [...], "failed": {src: why}, "missing": [...], "cached": [...]}}.
    A source already stamped is skipped unless `refresh`; a failed or absent source sets no stamp."""
    only = [s for s in (only or SOURCES) if s in SOURCES]
    cids = []
    for i in ids:
        c = canonical_id(i)
        if c and c not in cids:
            cids.append(c)
    recs = {c: load(c) or _new_record(c) for c in cids}
    report = {c: {"ok": [], "failed": {}, "missing": [], "cached": []} for c in cids}

    def wanted(c, src):
        if src in ("arxiv", "hf") and not c.startswith("arxiv:"):
            return False
        if src not in only:
            return False
        if not refresh and src in recs[c].get("fetched", {}):
            report[c]["cached"].append(src)
            return False
        return True

    # arXiv: batched
    todo = [c for c in cids if wanted(c, "arxiv")]
    for n in range(0, len(todo), arxiv_meta.BATCH):
        chunk = todo[n:n + arxiv_meta.BATCH]
        try:
            got = _fetch_arxiv_batch([c.split(":", 1)[1] for c in chunk])
        except SourceDown as e:
            for c in chunk:
                report[c]["failed"]["arxiv"] = str(e)
            continue
        for c in chunk:
            f = got.get(c.split(":", 1)[1])
            if f is None:
                report[c]["missing"].append("arxiv")
            else:
                recs[c] = merge(recs[c], "arxiv", f)
                report[c]["ok"].append("arxiv")
                save(recs[c])

    one = {"openalex": _fetch_openalex, "s2": _fetch_s2, "hf": lambda c: _fetch_hf(c.split(":", 1)[1])}
    for c in cids:
        for src in ("openalex", "s2", "hf"):
            if not wanted(c, src):
                continue
            try:
                f = one[src](c)
            except NotFound:
                report[c]["missing"].append(src)
                continue
            except SourceDown as e:
                report[c]["failed"][src] = str(e)
                continue
            except (KeyError, TypeError, AttributeError, ValueError) as e:
                report[c]["failed"][src] = f"unexpected payload: {e}"
                continue
            recs[c] = merge(recs[c], src, f)
            report[c]["ok"].append(src)
        if report[c]["ok"]:
            save(recs[c])
    return report


# ---------------------------------------------------------------- relations

def cites_within(ids):
    """{id: [other ids from `ids` that it cites]}, from the stored records' `references`.
    Ids without a record, or without references, map to []."""
    cids = [c for c in (canonical_id(i) for i in ids) if c]
    recs = {c: load(c) or {} for c in cids}
    alias = {}
    for c, r in recs.items():
        alias[c] = c
        if r.get("arxiv"):
            alias.setdefault("arxiv:" + r["arxiv"], c)
        if r.get("doi"):
            alias.setdefault("doi:" + r["doi"].lower(), c)
    out = {}
    for c in cids:
        refs = recs[c].get("references") or {}
        cited = {"arxiv:" + a for a in refs.get("arxiv", [])} | {"doi:" + d.lower() for d in refs.get("doi", [])}
        hit = {alias[x] for x in cited if x in alias and alias[x] != c}
        out[c] = [o for o in cids if o in hit]
    return out


# ---------------------------------------------------------------- kb pages

def kb_source_ids(wiki_dir=None):
    """Canonical ids from the `source:` frontmatter of every wiki page in the current kb."""
    if wiki_dir is None:
        from kb_distillery.config.paths import vault_root
        wiki_dir = os.path.join(vault_root(), "wiki")
    found = []
    line = re.compile(r"""^source:\s*["']?((?:arxiv|doi):[^"'\s]+)""", re.I)
    for dirpath, _, files in os.walk(wiki_dir):
        for name in sorted(files):
            if not name.endswith(".md"):
                continue
            try:
                with open(os.path.join(dirpath, name), encoding="utf-8") as fh:
                    if fh.readline().strip() != "---":
                        continue
                    for text in fh:
                        if text.strip() == "---":
                            break
                        m = line.match(text)
                        if m:
                            c = canonical_id(m.group(1))
                            if c and c not in found:
                                found.append(c)
                            break
            except OSError:
                continue
    return found


# ---------------------------------------------------------------- cli

def _summary(cid, r):
    parts = []
    if r["ok"]:
        parts.append("ok " + ",".join(r["ok"]))
    if r["cached"]:
        parts.append("cached " + ",".join(r["cached"]))
    if r["missing"]:
        parts.append("not found " + ",".join(r["missing"]))
    if r["failed"]:
        parts.append("failed " + ", ".join(f"{s} ({w})" for s, w in r["failed"].items()))
    return f"{cid}: " + ("; ".join(parts) or "nothing to do")


def main(argv=None):
    ap = argparse.ArgumentParser(prog="source_records", description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="harvest and store records")
    f.add_argument("ids", nargs="*")
    f.add_argument("--kb", action="store_true", help="every wiki page with source: arxiv:.. or doi:..")
    f.add_argument("--refresh", action="store_true", help="refetch sources already fetched")
    f.add_argument("--only", help="comma list of: " + ",".join(SOURCES))
    s = sub.add_parser("show", help="print one record")
    s.add_argument("id")
    args = ap.parse_args(argv)

    if args.cmd == "show":
        rec = load(args.id)
        if rec is None:
            print(f"no record for {args.id} (looked in {record_path(args.id)})", file=sys.stderr)
            return 1
        print(json.dumps(rec, ensure_ascii=False, indent=2, sort_keys=True))
        return 0

    ids = list(args.ids)
    bad = [i for i in ids if not canonical_id(i)]
    if bad:
        print("not an arXiv id or DOI: " + ", ".join(bad), file=sys.stderr)
        return 2
    if args.kb:
        ids += kb_source_ids()
    if not ids:
        print("nothing to fetch (give ids or --kb)", file=sys.stderr)
        return 2
    only = [x.strip() for x in args.only.split(",")] if args.only else None
    if only and not set(only) <= set(SOURCES):
        print("--only takes: " + ",".join(SOURCES), file=sys.stderr)
        return 2
    report = fetch(ids, refresh=args.refresh, only=only)
    for cid, r in report.items():
        print(_summary(cid, r))
    return 1 if any(r["failed"] for r in report.values()) else 0


if __name__ == "__main__":
    sys.exit(main())
