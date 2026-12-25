"""Outside links of a concept page: its code, its dataset or model, the paper that introduced it. 0 LLM.

A link is never taken from memory or from a model. Candidates are addresses printed in the reviewed papers next to the
concept's name, the arXiv numbers of the references that name it, the paper that several of them cite right after the
name of a dataset or model ("GSM8K (Cobbe et al., 2021)"), and what the public paper records
(kb_distillery.ingest.source_records) list for the paper that introduced it. Each one is opened, and kept only when the
page's own title, description or address names the concept.
"""
import collections
import html
import http.client
import re
import sys
import time
import urllib.error
from urllib.parse import urlparse

from kb_distillery.config import net
from kb_distillery.ingest import source_records
from kb_distillery.ingest.concept_names import MODEL, REFERENCES, name_pattern, without_references

MAX_LINKS = 5
MAX_OPEN = 15                       # candidates opened per concept
PAGE_BYTES = 600_000
NEAR = 260                          # characters between the name and an address printed with it
TIMEOUT_S = 20
BUSY_S = 300                        # the longest wait for a site that answers "too many requests", then one more try
_gave_up = set()                    # the sites that still refused after it: not asked again in this run
URL = re.compile(r"(?:https?://|(?<![\w./@])(?=(?:www\.)?(?:github\.com|huggingface\.co)/))[^\s<>\"'{}|\\^`\])]+", re.I)
ARXIV = re.compile(r"(?:arxiv[:.\s]*(?:org/(?:abs|pdf)/)?|abs/)\s*(\d{4}\.\d{4,5})", re.I)
# "we introduce GSM8K, a dataset": the verb, at most five words, the name, and then no further noun. "We present X, a
# version of CLIP" brings X and not CLIP: no such word stands in between, unless the new thing itself is called so ("a set for math called
# GSM8K", but not "an adapter for the model called CLIP")
INTRODUCES = re.compile(r"\b(?:we|paper|work|article|report)\b[^.]{0,60}?\b(?:introduc|present|propos|releas|creat|develop)\w*\s+"
                        r"(?:(?:(?!(?:of|for|on|from|with|to|in|into|using|via|based|over|than|and|that|which|by)\b)[\w-]+,?\s+){0,5}"
                        r"|(?:(?!\b(?:of|for|on|from|with|to|in|into|using|via|over|than|by|that|which)\s+(?:the|an?|this|our|existing)\b)[^.]){0,120}?"
                        r"\b(?:called|named|dubbed|termed)\s+)[\"'(“‘]?$", re.I)
# an idea's name is made of common words, so any word before it makes it another idea ("we introduce focal self-attention"): only these may
_PLAIN = "|".join("a an the new novel simple general generic our method technique approach framework algorithm concept idea notion paradigm of".split())
INTRODUCES_IDEA = re.compile(r"\b(?:we|paper|work|article|report)\b[^.]{0,60}?\b(?:introduc|present|propos|releas|creat|develop)\w*\s+"
                             rf"(?:(?:(?:{_PLAIN})\s+){{0,6}}"
                             r"|(?:(?!\b(?:of|for|on|from|with|to|in|into|using|via|over|than|by|that|which)\s+(?:the|an?|this|our|existing)\b)[^.]){0,120}?"
                             r"\b(?:called|named|dubbed|termed)\s+)[\"'(\u201c\u2018]?$", re.I)
NAMED_AFTER = re.compile(r"[\"')”’]*\s*(?:\([^)]{1,60}\)\s*)?(?:[,:;.(–—]|$|(?:a|an|the|which|that|as|to|is|for)\b)", re.I)
LATER_WORK = re.compile(r"\b(?:survey|review|overview|revisit\w*|rethinking|tutorial|understanding|towards?)\b", re.I)
# words a dataset's or model's address may hold besides the name; any other makes it something built from it
SAME_THING = {"instruct", "base", "chat", "hf", "it", "dataset", "data", "bench", "benchmark", "test", "train", "main", "full", "mini",
              "small", "medium", "large", "preview", "math", "coder", "vl"}
# and the words a repository's name may hold besides it ("open_clip" is CLIP, "bert_score" is not BERT)
SAME_CODE = SAME_THING | {"official", "pytorch", "torch", "jax", "tf", "tensorflow", "keras", "code", "implementation", "release", "open", "python", "py",
                          "repo", "model", "models", "lib", "library", "project", "paper", "src", "llm", "lm", "tools", "toolkit"}
# the citation right after a name, one work alone in its brackets: "GSM8K [12]", "the GSM8K dataset (Cobbe et al., 2021a)"
CITED = re.compile(r"\s*(?:(?:dataset|benchmark|corpus|model)s?)?\s*[\[(]\s*(?:(\d{1,3})\s*\]"
                   r"|([A-Z][\w'-]+)(?:\s+(?:et\s+al\.?|(?:and|&)\s+[A-Z][\w'-]+))?,?\s*\(?((?:19|20)\d\d[a-z]?)\s*\))")
ARXIV_NUMBER = re.compile(r"(?<!\d)(\d{4}\.\d{4,5})(?!\d)")
YEAR = re.compile(r"(?<![\d.:/])(?:19|20)\d\d[a-z]?(?![\w]|\.\d)")
AGREE = 2                           # papers that must cite the same work after the name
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


def cited(pattern, papers):
    """The arXiv address of the work that most of these papers cite right after the name, "" when fewer than AGREE do or
    another work comes close: a name in a list is followed by its neighbour's citation too."""
    votes = collections.Counter()
    for pages in papers:
        text, mine = "\n".join(pages), set()
        heads = list(REFERENCES.finditer(text))
        if not heads:
            continue
        body, refs = text[:heads[-1].start()], text[heads[-1].end():]
        for m in pattern.finditer(body):
            c = CITED.match(body, m.end())
            if not c or c.group(1) and len(heads) > 1:       # two numbered lists: which one is meant is not clear
                continue
            if number := _reference(refs, *c.groups()):
                mine.add(number)
        votes.update(mine)
    (first, n), (_second, k) = [*votes.most_common(2), ("", 0), ("", 0)][:2]
    return f"https://arxiv.org/abs/{first}" if n >= AGREE and n * 2 >= k * 3 else ""


def _reference(refs, number, author, year):
    """The arXiv number of one entry of a reference list, "" when it is not clear: found by the entry's number, or by its
    first author's name and its year, where every entry that fits must give the same one."""
    if number:
        m = re.search(rf"^\s*(?:\[{number}\]|{number}\.)\s", refs, re.M)
        if not m:
            return ""
        entry = refs[m.end():m.end() + 700]
        end = re.search(rf"\n\s*(?:\[{int(number) + 1}\]|{int(number) + 1}\.)\s", entry)
        got = set(ARXIV_NUMBER.findall(entry[:end.start()] if end else entry[:300]))
        return got.pop() if len(got) == 1 else ""
    got = set()
    for m in re.finditer(rf"^[^\n]{{0,25}}?\b{re.escape(author)}\b", refs, re.M):
        if refs[:m.start()].rstrip()[-1:] not in ("", ".", "]", *"0123456789"):
            continue                                        # a line inside an entry: a second author
        entry = refs[m.start():m.start() + 900]
        when = YEAR.search(entry)
        if not when or when.group() != year:                # the entry's own year, not that of the next one
            continue
        rest = re.split(r"(?<=[.\d])\s*\n(?=\s*(?:\[|[A-Z]))", entry[when.end():], maxsplit=1)[0]
        got.add(" ".join(sorted(set(ARXIV_NUMBER.findall(entry[:when.end()] + rest)))))
    return got.pop() if len(got) == 1 and " " not in "".join(got) else ""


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
    get, host = get or (lambda u: net.public_get(u, PAGE_BYTES, timeout=TIMEOUT_S, cut=True)), urlparse(url).hostname
    if host in _gave_up:
        if failed is not None:
            failed.add(url)
        return None
    try:
        try:
            data, ctype, final = get(url)
        except urllib.error.HTTPError as e:
            if e.code != 429:
                raise
            after = str((e.headers or {}).get("Retry-After") or "")
            wait = int(after) if after.isdigit() else BUSY_S
            _gave_up.add(host)
            if wait > BUSY_S:
                raise
            time.sleep(wait)
            data, ctype, final = get(url)
            _gave_up.discard(host)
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


def is_itself(names, url, others=SAME_THING):
    """Is this dataset or model the named one, not something built from it (`Llama-3-Nemotron` is no Llama)?"""
    tokens = [t for t in re.split(r"[^a-z0-9]+", urlparse(url).path.rsplit("/", 1)[-1].lower()) if t]
    for name in names:
        key = re.sub(r"[^a-z0-9]+", "", name.lower())
        for i in range(len(tokens)):
            for j in range(i + 1, len(tokens) + 1):
                run = "".join(tokens[i:j])
                if key and run.startswith(key) and re.fullmatch(r"(?:\d+[a-z]?)?", run[len(key):]):
                    rest = [t for t in tokens[:i] + tokens[j:] if not any(c.isdigit() for c in t)]
                    if set(rest) <= others:
                        return True
    return False


def _named_in(pattern, names, url, page, kind, resource):
    """Is this page about the concept? A repository, a dataset or a model says so in its address, a paper as the thing it
    introduces, the site of a dataset or model by starting its title with the name. A page that only has a method's name
    in its title is somebody's text about it."""
    if kind in ("dataset", "model"):
        return is_itself(names, url)
    if kind == "code":
        return is_itself([n for n in names if len(_bare(n)) > 3], url, SAME_CODE)
    if kind == "paper":
        return introduces(pattern, page, resource)
    return resource and bool(pattern.match(page["title"]))


def introduces(pattern, page, resource):
    """Does the paper itself bring the concept: its title is `Name: ...`, or its abstract says "we introduce Name, a ..."?
    A paper on a concept that was there before, or on a version of it, is not its source, and no link is better than a
    wrong one. `resource`: the concept is a model, dataset or benchmark, whose name may follow what it is ("the dataset X")."""
    title = re.sub(r"^\[[\w./-]+\]\s*", "", page["title"])
    if LATER_WORK.search(title):
        return False
    m = pattern.match(title)
    if m and re.match(r"\s*(?:\([^)]*\)\s*)?(?::|$)", title[m.end():]):
        return True
    verb = INTRODUCES if resource else INTRODUCES_IDEA
    return any(verb.search(s[:m.start()]) and NAMED_AFTER.match(s[m.end():])
               for s in re.split(r"(?<=[.!?])\s+", page["about"]) for m in pattern.finditer(s))


def brings(pattern, title, pages, resource):
    """Does a reviewed paper introduce the concept, by its title and first three pages? A digest's word for it is not enough."""
    return introduces(pattern, {"title": title.split(" \u2013 ", 1)[-1], "about": " ".join(without_references(pages)[:3])}, resource)


def find(concept, names, pattern, papers, own=(), get=None, records=None, was=(), own_papers=(), citing=()):
    """The concept's links, [{label, url, note}], at most MAX_LINKS. `papers`: the pages of its reviewed papers;
    `own`: the ids (`arxiv:…`) of reviewed papers that introduce it, `own_papers` their pages; `records(ids)`: their public records;
    `citing`: the pages of every paper that names it, asked which work they cite for it;
    `was`: the links it has now, asked again even when no paper read here prints them; when something could not be reached,
    one of those that was not refuted stays. A concept's `refused` addresses, taken out by hand, are never used."""
    records = records or _records
    resource = concept.get("type") == "resource"
    if concept.get("resource") == MODEL:                      # the report of one version is not where the family comes from
        pattern_own = name_pattern([concept.get("name") or names[0]]) or pattern
    else:
        pattern_own = pattern
    theirs = set(candidates(pattern, own_papers))
    own_urls = [f"https://arxiv.org/abs/{i[6:]}" if i.startswith("arxiv:") else f"https://doi.org/{i[4:]}" for i in own]
    refused = {_tidy(u).lower() for u in concept.get("refused") or []}
    was = [x for x in was if x["url"].lower() not in refused]
    have = [x["url"] for x in was]
    found, seen, failed, opened = [], set(), set(), 0

    def add(url, official=False, given=False):
        nonlocal opened
        kind = kind_of(url)
        if not kind or url in seen or url.lower() in refused or opened >= MAX_OPEN and not given and url not in have:
            return None
        if not given and kind in ("dataset", "model", "code") and not _named_in(pattern_own, names, url, None, kind, resource):
            return None                                     # its address decides: a paper's record can list dozens of others
        seen.add(url)
        opened += 1
        page = open_page(url, get, failed)
        if page is None or not (given or _named_in(pattern_own, names, url, page, kind, resource)
                                or kind == "project" and url in theirs and pattern_own.search(page["title"])):
            return None
        row = {"kind": kind, "url": url, "title": page["title"], "official": official,
               "origin": kind == "paper" and (given or introduces(pattern_own, page, resource))}
        found.append(row)
        return row

    for u in own_urls:
        add(u, given=True)
    printed = sorted(candidates(pattern, papers), key=lambda u: ORDER.get(kind_of(u), 9))
    for u in [u for u in [*have, *printed] if kind_of(u) == "paper"]:
        if any(x["origin"] for x in found):
            break
        add(u)
    if resource and not any(x["origin"] for x in found) and (url := cited(pattern_own, citing)):
        seen.discard(url)                                   # it may have been opened and refused for its abstract alone
        row = add(url, given=True)
        if row and concept.get("resource") == MODEL and not _titled(pattern_own, row["title"]):
            found.remove(row)
    origin = next((x for x in found if x["origin"]), None)
    if origin and (cid := source_records.canonical_id(origin["url"])):
        rec = records(cid) or {}
        if not rec:
            failed.add(cid)
        uploads = {str(x).split("/")[0].lower() for x in [*(rec.get("datasets") or []), *(rec.get("models") or [])]
                   if is_itself(names, f"https://huggingface.co/{x}")}
        for u in [_tidy(u) for u in rec.get("code") or []]:
            if kind_of(u) != "code":
                add(u, official=True, given=True)
            elif row := add(u, given=True):
                row["official"] = u in theirs or _is_code_of(u, row["title"], origin["title"], uploads)
                if not row["official"] and not is_itself([n for n in names if len(_bare(n)) > 3], u, SAME_CODE):
                    found.remove(row)                       # anybody can enter a repository there: a course project, say
        for u in [*(f"https://huggingface.co/datasets/{d}" for d in rec.get("datasets") or []),
                  *(f"https://huggingface.co/{m}" for m in rec.get("models") or [])]:
            if resource:
                add(u, official=False)
    for u in [u for u in [*printed, *have] if kind_of(u) != "paper"]:
        add(u)
    owners = {urlparse(x["url"]).path.split("/")[1].lower() for x in found if x["kind"] == "code" and x["official"]}
    for x in found:                         # the authors' own upload: theirs in name, or printed in the paper that brings it
        if x["kind"] in ("dataset", "model"):
            parts = [p for p in urlparse(x["url"]).path.lower().split("/") if p and p != "datasets"]
            x["official"] = parts[0] in owners or bool(own) and x["url"] in printed or _bare(parts[0]) == _bare(concept.get("name"))
    new = _pick(found)
    if failed:
        now = {x["url"] for x in new}
        kept = [x for x in was if x["url"] not in now and not (origin and kind_of(x["url"]) == "paper") and (x["url"] in failed or x["url"] not in seen and kind_of(x["url"]) in ("code", "dataset", "model"))]
        new = [x for x in new if x["label"] not in {k["label"] for k in kept}] + kept       # no second "Code" beside the one it had
    return new[:MAX_LINKS]


def _is_code_of(url, about, paper, uploads):
    """Does a repository belong to a paper: its name is in the paper's title, the paper's title is in its own, or its
    owner also uploaded the dataset or model (`uploads`)?"""
    owner, name = urlparse(url).path.strip("/").split("/")[:2]
    paper = _bare(re.sub(r"^\[[\w./-]+\]\s*", "", paper))
    return len(_bare(name)) > 4 and _bare(name) in paper or len(paper) > 15 and paper in _bare(about) or owner.lower() in uploads


def _titled(pattern, title):
    """Is this the paper of the model itself: its title holds the name, and not as one version of a family (`GPT-4`)?"""
    return any(not re.match(r"[\s-]?[A-Za-z]?\d", title[m.end():]) for m in pattern.finditer(title))


def _bare(name):
    return re.sub(r"[^a-z0-9]+", "", str(name or "").lower())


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
