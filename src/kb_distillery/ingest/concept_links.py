"""Outside links of a concept page: its code, its dataset or model, the paper that introduced it. 0 LLM.

A link is never taken from memory or from a model. Candidates are addresses printed in the reviewed papers next to the
concept's name, the arXiv numbers of the references that name it, and what the public paper records
(kb_distillery.ingest.source_records) list for the paper that introduced it. Each one is opened, and kept only when the
page's own title, description or address names the concept.
"""
import html
import http.client
import re
import sys
import urllib.error
from urllib.parse import urlparse

from kb_distillery.config import net
from kb_distillery.ingest import source_records

MAX_LINKS = 5
MAX_OPEN = 15                       # candidates opened per concept
PAGE_BYTES = 600_000
NEAR = 260                          # characters between the name and an address printed with it
TIMEOUT_S = 20
URL = re.compile(r"(?:https?://|(?<![\w./@])(?=(?:www\.)?(?:github\.com|huggingface\.co)/))[^\s<>\"'{}|\\^`\])]+", re.I)
ARXIV = re.compile(r"(?:arxiv[:.\s]*(?:org/(?:abs|pdf)/)?|abs/)\s*(\d{4}\.\d{4,5})", re.I)
# "we introduce GSM8K, a dataset": the verb, at most five words, the name, and then no further noun
INTRODUCES = re.compile(r"\b(?:we|paper|work|article|report)\b[^.]{0,60}?\b(?:introduc|present|propos|releas|creat|develop)\w*\s+(?:[\w-]+,?\s+){0,5}[\"'(“‘]?$", re.I)
NAMED_AFTER = re.compile(r"[\"')”’]*\s*(?:\([^)]{1,60}\)\s*)?(?:[,:;.(–—]|$|(?:a|an|the|which|that|as|to|is|for)\b)", re.I)
LATER_WORK = re.compile(r"\b(?:survey|review|overview|revisit\w*|rethinking|tutorial|understanding|towards?)\b", re.I)
# words a dataset's or model's address may hold besides the name; any other makes it something built from it
SAME_THING = {"instruct", "base", "chat", "hf", "it", "dataset", "data", "bench", "benchmark", "test", "train", "main", "full", "mini",
              "small", "medium", "large", "preview", "math", "coder", "vl"}
ORDER = {"paper": 0, "code": 1, "dataset": 2, "model": 2, "project": 3}


def candidates(pattern, papers):
    """[(url, near text)] of the addresses printed near the concept's name in these papers ([[page text]])."""
    out = {}
    for pages in papers:
        text = "\n".join(pages)
        text = re.sub(r"(https?://\S*(?:[/_-]|\.(?=\s*\n\s*[a-z0-9])))\s*\n\s*(?=\S)", r"\1", text)      # broken over two lines
        spots = [(m.start(), m.end()) for m in pattern.finditer(text)]
        for m in [*URL.finditer(text), *ARXIV.finditer(text)]:
            if not any(s - NEAR < m.start() < e + NEAR for s, e in spots):
                continue
            url = f"https://arxiv.org/abs/{m.group(1)}" if m.re is ARXIV else _tidy(m.group())
            if url:
                out.setdefault(url, True)
    return list(out)


def _tidy(url):
    url = re.split(r"\.?\[", url)[0].rstrip(".,;:!?'\"*_")         # the next reference's number runs on: `….08774.[46`
    url = url if "://" in url else "https://" + url
    m = source_records.ARXIV_URL.search(url)
    if m:
        return f"https://arxiv.org/abs/{m.group(1)}"
    if "doi.org/" in url and (cid := source_records.canonical_id(url)) and cid.startswith("arxiv:"):
        return f"https://arxiv.org/abs/{cid[6:]}"
    try:
        p = urlparse(url)
    except ValueError:
        return ""
    if p.hostname in ("github.com", "www.github.com"):             # the repository, not a file in it
        parts = [x for x in p.path.split("/") if x][:2]
        return f"https://github.com/{'/'.join(parts).removesuffix('.git')}" if len(parts) == 2 else ""
    return url.split("#")[0].rstrip("/")


def kind_of(url):
    p = urlparse(url)
    host = (p.hostname or "").removeprefix("www.")
    if host == "github.com":
        return "code"
    if host == "huggingface.co":
        if p.path.startswith("/datasets/"):
            return "dataset"
        if p.path.startswith(("/papers/", "/spaces/", "/blog", "/docs", "/collections/")) or p.path.count("/") != 2:
            return ""
        return "model"
    if host.endswith(("semanticscholar.org", "wikipedia.org", "google.com", "twitter.com", "x.com")):
        return ""
    if host in ("arxiv.org", "doi.org", "aclanthology.org", "openreview.net"):
        return "paper"
    return "project"


def open_page(url, get=None, failed=None):
    """{title, about} of a page that answered, None when it did not (in `failed` unless it is gone for good). `get(url)` → (bytes, type, final url)."""
    try:
        data, ctype, final = (get or (lambda u: net.public_get(u, PAGE_BYTES, timeout=TIMEOUT_S, cut=True)))(url)
    except (net.FetchRefused, urllib.error.URLError, http.client.HTTPException, OSError, ValueError) as e:
        if failed is not None and getattr(e, "code", getattr(e, "status", None)) not in (404, 410):
            failed.add(url)
        print(f"  {url}: not opened ({e})", file=sys.stderr)
        return None
    if "html" not in ctype.lower():
        return None
    text = data.decode("utf-8", "replace")

    def meta(*names):
        for n in names:
            for tag in re.findall(r"<meta\b[^>]*>", text, re.I):
                if re.search(rf"(?:name|property)=[\"']{re.escape(n)}[\"']", tag, re.I):
                    m = re.search(r"content=\"([^\"]*)\"|content='([^']*)'", tag, re.S | re.I)
                    if m:
                        return " ".join(html.unescape(m.group(1) or m.group(2) or "").split())
        return ""
    m = re.search(r"<title[^>]*>(.*?)</title>", text, re.S | re.I)
    title = meta("citation_title", "og:title") or (" ".join(html.unescape(m.group(1)).split()) if m else "")
    return {"title": title, "about": meta("citation_abstract", "og:description", "description"), "url": final}


def is_itself(names, url):
    """Is this dataset or model the named one, not something built from it (`Llama-3-Nemotron` is no Llama)?"""
    tokens = [t for t in re.split(r"[^a-z0-9]+", urlparse(url).path.rsplit("/", 1)[-1].lower()) if t]
    for name in names:
        key = re.sub(r"[^a-z0-9]+", "", name.lower())
        for i in range(len(tokens)):
            for j in range(i + 1, len(tokens) + 1):
                run = "".join(tokens[i:j])
                if key and run.startswith(key) and re.fullmatch(r"(?:\d+[a-z]?)?", run[len(key):]):
                    rest = [t for t in tokens[:i] + tokens[j:] if not any(c.isdigit() for c in t)]
                    if set(rest) <= SAME_THING:
                        return True
    return False


def _named_in(pattern, names, url, page, kind):
    """Is this page about the concept? A repository says so in its address or title, a dataset or
    model in its address, a project page in its title, a paper in its title or, as the thing it introduces, in its abstract."""
    path = re.sub(r"[^a-z0-9]+", "", urlparse(url).path.rsplit("/", 1)[-1].lower())
    keys = [k for k in (re.sub(r"[^a-z0-9]+", "", n.lower()) for n in names) if len(k) > 3]
    if kind in ("dataset", "model"):
        return is_itself(names, url)
    if kind == "code" and any(path.startswith(k) or path.endswith(k) for k in keys):
        return True
    if pattern.search(page["title"]):
        return True
    if kind == "paper":
        return introduces(pattern, page)
    return False


def introduces(pattern, page):
    """Does the paper itself bring the concept: its title is `Name: ...`, or its abstract says "we introduce Name, a ..."?
    A paper on a concept that was there before is not its source, and no link is better than a wrong one."""
    title = re.sub(r"^\[[\w./-]+\]\s*", "", page["title"])
    if LATER_WORK.search(title):
        return False
    m = pattern.match(title)
    if m and re.match(r"\s*(?:\([^)]*\)\s*)?:", title[m.end():]):
        return True
    return any(INTRODUCES.search(s[:m.start()]) and NAMED_AFTER.match(s[m.end():])
               for s in re.split(r"(?<=[.!?])\s+", page["about"]) for m in pattern.finditer(s))


def find(concept, names, pattern, papers, own=(), get=None, records=None, was=()):
    """The concept's links, [{label, url, note}], at most MAX_LINKS. `papers`: the pages of its reviewed papers;
    `own`: the ids (`arxiv:…`) of reviewed papers that introduce it; `records(ids)`: their public records;
    `was`: the links it has now. When something could not be reached, one of those that was not refuted stays."""
    records = records or _records
    own_urls = [f"https://arxiv.org/abs/{i[6:]}" if i.startswith("arxiv:") else f"https://doi.org/{i[4:]}" for i in own]
    found, seen, failed, opened = [], set(), set(), 0

    def add(url, official=False, given=False):
        nonlocal opened
        kind = kind_of(url)
        if not kind or url in seen or opened >= MAX_OPEN:
            return None
        seen.add(url)
        opened += 1
        page = open_page(url, get, failed)
        if page is None or not (given or _named_in(pattern, names, url, page, kind)):
            return None
        row = {"kind": kind, "url": url, "title": page["title"], "official": official,
               "origin": kind == "paper" and (given or introduces(pattern, page))}
        found.append(row)
        return row

    for u in own_urls:
        add(u, given=True)
    printed = sorted(candidates(pattern, papers), key=lambda u: ORDER.get(kind_of(u), 9))
    for u in [u for u in printed if kind_of(u) == "paper"]:
        if any(x["origin"] for x in found):
            break
        add(u)
    origin = next((x for x in found if x["origin"]), None)
    if origin and (cid := source_records.canonical_id(origin["url"])):
        rec = records(cid) or {}
        if not rec:
            failed.add(cid)
        for u in rec.get("code") or []:
            add(_tidy(u), official=True, given=True)
        for u in [*(f"https://huggingface.co/datasets/{d}" for d in rec.get("datasets") or []),
                  *(f"https://huggingface.co/{m}" for m in rec.get("models") or [])]:
            if concept.get("type") == "resource":
                add(u, official=False)
    for u in [u for u in printed if kind_of(u) != "paper"]:
        add(u)
    owners = {urlparse(x["url"]).path.split("/")[1].lower() for x in found if x["kind"] == "code" and x["official"]}
    for x in found:                         # the authors' own upload: theirs in name, or printed in the paper that brings it
        if x["kind"] in ("dataset", "model"):
            parts = [p for p in urlparse(x["url"]).path.lower().split("/") if p and p != "datasets"]
            x["official"] = parts[0] in owners or bool(own) and x["url"] in printed
    new = _pick(found)
    if failed:
        have = {x["url"] for x in new}
        kept = [x for x in was if x["url"] not in have and (x["url"] not in seen or x["url"] in failed)]
        new = [x for x in new if x["label"] not in {k["label"] for k in kept}] + kept       # no second "Code" beside the one it had
    return new[:MAX_LINKS]


def _pick(found):
    """One paper, one repository (the official one when known), then datasets, models and project pages."""
    out, have = [], {}
    limits = {"paper": 1, "code": 1, "dataset": 2, "model": 2, "project": 1}
    for x in sorted(found, key=lambda x: (ORDER[x["kind"]], not x["origin"], not x["official"])):
        most = limits[x["kind"]] if x["official"] or x["kind"] == "project" else 1           # one unconfirmed upload is enough
        if x["kind"] == "paper" and not x["origin"] or have.get(x["kind"], 0) >= most:
            continue
        have[x["kind"]] = have.get(x["kind"], 0) + 1
        label = {"paper": "Original paper", "code": "Code", "dataset": "Dataset", "model": "Model", "project": "Project page"}[x["kind"]]
        host = urlparse(x["url"]).path.strip("/")
        if x["kind"] == "paper":
            note = re.sub(r"^\[[\w./-]+\]\s*", "", x["title"])
        elif x["kind"] == "code":
            note = host if x["official"] else f"{host}, unofficial or not confirmed as the authors' own"
        else:
            note = x["title"] if x["kind"] == "project" else host.removeprefix("datasets/") + (
                "" if x["official"] else ", not confirmed as the authors' own")
        out.append({"label": label, "url": x["url"], "note": " ".join(note.replace("[", "(").replace("]", ")").split())[:120]})
    return out[:MAX_LINKS]


def _records(cid):
    """The public record of a paper; only what lists its code, models and datasets is asked for."""
    source_records.fetch([cid], only=["hf"])
    return source_records.load(cid)
