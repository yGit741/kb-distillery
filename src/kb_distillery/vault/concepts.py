"""The concept ledger of a kb with the review digest profile: `meta/concepts.jsonl`.

Every concept a review names is recorded here, with what each review says about it. A concept gets a wiki page only
when enough reviews share it (`bar`); until then it is a waiting name. A page's references and a review's
"Connected pages" are rendered from this file, so digesting a review again replaces its rows and never repeats them.

One JSON object per line, sorted, so a digest changes only the lines of its own review:

    {"concept": "clip", "type": "resource", "name": "CLIP", "also": [...], "definition": "...", "area": "..."}
    {"mention": "clip", "review": "paper-2024-x", "source": "arxiv:2410.02746", "role": "main", "kind": "uses", ...}

Whether a concept has a page is not stored: the wiki says so.
"""
import hashlib
import json
import os
import re
import unicodedata

LEDGER_REL = "meta/concepts.jsonl"
STAGED = "concepts.jsonl"                                      # its name in an ingest session, until finalize saves it
TYPES = ("idea", "question", "resource", "math-tool")         # the concept types a review may name, in display order
KINDS = ("introduces", "uses", "addresses")                    # what a review's paper does with a concept
KIND_LABELS = {"introduces": "Introduces", "uses": "Uses", "addresses": "Helps answer"}
DEFAULT_MIN_REVIEWS = 2
MATH_TOOL_USES = 2                                             # a math tool needs this many papers that really use it
CONCEPT_KEYS = ("type", "name", "also", "definition", "area", "variant_of", "formula", "scoring", "example", "resource")
# what `ingest concepts write` adds to a concept (kb_distillery.ingest.concept_write): the text of its page, and in
# `written` what it was written from and a hash of what the page then said, so text changed by hand is never replaced
WRITTEN_KEYS = ("opening", "used_for", "figure", "links", "written")


class LedgerError(ValueError):
    """meta/concepts.jsonl holds a line that is not a concept or a mention; the message names the line."""


def name_key(name):
    """What two spellings of one name share: `Chain-of-Thought` and `chain of thought` are the same key."""
    s = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "", s)


def min_reviews(cfg=None):
    """`[digest.review] min_reviews` of the kb: how many reviews of different papers a concept needs for a page."""
    if cfg is None:
        from kb_distillery.config import kb as kbconfig
        cfg = kbconfig.current()
    r = (cfg.section("digest") if cfg else {}).get("review")
    value = (r if isinstance(r, dict) else {}).get("min_reviews", DEFAULT_MIN_REVIEWS)
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ValueError(f"kb.toml [digest.review] min_reviews must be a whole number of 1 or more, not {value!r}")
    return value


def declared_types(cfg=None):
    """The TYPES the kb declares under `[types.concept]`, the only ones a digest may use."""
    from kb_distillery.vault import kbtypes
    have = kbtypes.load(cfg).concept_types
    return [t for t in TYPES if t in have]


def review_kb(root=None):
    """Does the active kb, or the one in `root`, digest with the review profile?"""
    from kb_distillery.config import kb as kbconfig
    try:
        cfg = kbconfig.load_dir(root, strict=False) if root else kbconfig.current()
    except kbconfig.KbConfigError:
        return False
    return bool(cfg) and cfg.section("digest").get("profile") == "review"


class Ledger:
    def __init__(self, concepts=None, mentions=None):
        self.concepts = dict(concepts or {})                   # slug -> {type, name, ...}
        self.mentions = dict(mentions or {})                   # (concept slug, review slug) -> {role, kind, says, ...}

    # ---- reading ----

    def of(self, slug):
        """The mentions of a concept, main ones first, then by review number and page slug."""
        rows = [dict(m, review=r) for (c, r), m in self.mentions.items() if c == slug]

        def number(m):
            return m["number"] if isinstance(m.get("number"), int) else 10**9
        return sorted(rows, key=lambda m: (m.get("role") != "main", number(m), m["review"]))

    def by_review(self, review):
        return {c: m for (c, r), m in self.mentions.items() if r == review}

    def numbers(self):
        """{review: its number}"""
        return {r: m["number"] for (_c, r), m in self.mentions.items() if m.get("number")}

    def find(self, name, ctype=None):
        """The slug of a concept known by this name or another of its names; None when no concept, or more than one,
        fits. `ctype` narrows the search: the same name may stand for a method and for a benchmark."""
        key = name_key(name)
        hits = [s for s, c in self.concepts.items()
                if key and key in {name_key(n) for n in (c.get("name"), *(c.get("also") or []))}
                and (ctype is None or c.get("type") == ctype)]
        return hits[0] if len(hits) == 1 else None

    def qualifies(self, slug, needed=DEFAULT_MIN_REVIEWS, reviews=None):
        """Does this concept have enough reviews for a page? Two reviews of one paper count once. `reviews`: the
        pages that exist; a mention by a review that is gone does not count."""
        rows = [m for m in self.of(slug) if reviews is None or m["review"] in reviews]

        def paper(m):
            return m.get("source") or m["review"]

        if len({paper(m) for m in rows}) < needed:
            return False
        ctype = (self.concepts.get(slug) or {}).get("type")
        if ctype in ("idea", "question"):
            return any(m.get("about") for m in rows)
        if ctype == "math-tool":
            return len({paper(m) for m in rows if m.get("role") == "main"}) >= MATH_TOOL_USES
        return True

    def links(self, slug):
        """[{to, kind, ...}] the relations this concept states: the judged ones, and the base its first digest gave it as long
        as nothing between the two was judged."""
        c = self.concepts.get(slug) or {}
        rows = [r for r in c.get("relations") or [] if r.get("to") in self.concepts]
        base = c.get("variant_of")
        if base and base != slug and base not in {r["to"] for r in rows}:
            rows = [{"to": base, "kind": "variant-of"}, *rows]
        return rows

    def linked_from(self, slug):
        """[(concept, its relation to `slug`)], by concept."""
        return [(s, r) for s in sorted(self.concepts) for r in self.links(s) if r["to"] == slug]

    def neighbours(self, slug):
        """The concepts joined to this one by a relation, in either direction."""
        return {r["to"] for r in self.links(slug)} | {s for s, _r in self.linked_from(slug)}

    # ---- writing ----

    def _set_relations(self, slug, rows):
        if rows:
            self.concepts[slug]["relations"] = rows
        else:
            self.concepts[slug].pop("relations", None)

    def unjudge(self, a, b):
        """Forget what was judged between two concepts."""
        for s, other in ((a, b), (b, a)):
            if (self.concepts.get(s) or {}).get("relations"):
                self._set_relations(s, [r for r in self.concepts[s]["relations"] if r["to"] != other])

    def judge(self, a, b, found=None):
        """Between these two concepts holds `found` ({from, to, kind, why, review, quote, page}, or {from, to, kind, why,
        general: true} for one that a person added as general knowledge, without a quote) or nothing: it replaces
        every earlier relation of the two, the base a digest gave included."""
        self.unjudge(a, b)
        for s, other in ((a, b), (b, a)):
            if (self.concepts.get(s) or {}).get("variant_of") == other:
                del self.concepts[s]["variant_of"]
        if found:
            rows = [*(self.concepts[found["from"]].get("relations") or []), {k: v for k, v in found.items() if k != "from"}]
            self._set_relations(found["from"], sorted(rows, key=lambda r: (r["kind"], r["to"])))

    def drop_review(self, review):
        """Forget what a review said (it is digested again, or gone) -> the slugs it had named."""
        gone = [c for c, r in self.mentions if r == review]
        for c in gone:
            del self.mentions[(c, review)]
        return gone

    def prune(self, keep=()):
        """Drop the concepts no review names any more, except those in `keep` (they have a page)."""
        named = {c for c, _r in self.mentions}
        for slug in [s for s in self.concepts if s not in named and s not in keep]:
            del self.concepts[slug]

    def add_concept(self, slug, row):
        """Record a new concept; a known one keeps what it has and takes only what it lacks, and new other names."""
        row = {k: row[k] for k in CONCEPT_KEYS if row.get(k)}
        have = self.concepts.setdefault(slug, {})
        for k, v in row.items():
            if k != "also" and not have.get(k):
                have[k] = v
        taken = {name_key(have.get("name"))}
        also = []
        for n in [*(have.get("also") or []), *([row["name"]] if row.get("name") else []), *(row.get("also") or [])]:
            if name_key(n) and name_key(n) not in taken:
                taken.add(name_key(n))
                also.append(n)
        if also:
            have["also"] = also

    def add_mention(self, slug, review, row):
        self.mentions[(slug, review)] = {k: v for k, v in row.items() if v not in (None, "", [], False)}

    def merge(self, old, new):
        """Concept `old` is the same as `new`: its mentions and names move there. A review that named both keeps its
        main mention."""
        if old == new or old not in self.concepts:
            return
        rename = new not in self.concepts                      # nothing to merge with: it keeps its base
        merged = 0 if rename else 1 + (self.concepts[new].get("merged") or 0) + (self.concepts[old].get("merged") or 0)
        gone = self.concepts.pop(old)
        self.add_concept(new, {k: v for k, v in gone.items() if rename or k != "variant_of"})
        if rename:
            self.concepts[new].update({k: gone[k] for k in WRITTEN_KEYS if gone.get(k)})
        if merged:                                             # what was judged of `new` before did not know `old`
            self.concepts[new]["merged"] = merged
        if gone.get("refused"):                                # links taken out by hand stay out
            self.concepts[new]["refused"] = sorted({*gone["refused"], *(self.concepts[new].get("refused") or [])})
        for (c, r) in [k for k in self.mentions if k[0] == old]:
            m = self.mentions.pop((c, r))
            have = self.mentions.get((new, r))
            if have is None or (have.get("role") != "main" and m.get("role") == "main"):
                self.mentions[(new, r)] = m
        for s, c in self.concepts.items():
            if c.get("variant_of") == old:
                c["variant_of"] = new
            rows, seen = [], set()
            stated = [*(c.get("relations") or []), *((gone.get("relations") or []) if s == new else [])]
            for r in sorted(stated, key=lambda r: bool(r.get("general"))):           # one with a quote goes first
                r = {**r, "to": new} if r["to"] == old else r
                if r["to"] != s and r["to"] not in seen:
                    seen.add(r["to"])
                    rows.append(r)
            self._set_relations(s, rows)
        proven = {r["to"] for r in self.concepts[new].get("relations") or [] if not r.get("general")}
        proven |= {s for s, r in self.linked_from(new) if not r.get("general")}
        for s, c in self.concepts.items():                     # nor does general knowledge stay beside a quote the other way round
            other = {new} if s in proven else proven if s == new else ()
            if any(r.get("general") and r["to"] in other for r in c.get("relations") or []):
                self._set_relations(s, [r for r in c["relations"] if not (r.get("general") and r["to"] in other)])
        if (self.concepts.get(new) or {}).get("variant_of") == new:
            del self.concepts[new]["variant_of"]

    def settle_introduced(self, slugs=None):
        """A paper did not introduce what an earlier paper already deals with: its mention becomes `uses`. Papers are
        told apart by the month in their arXiv ids -> the reviews whose mention changed."""
        def month(m):
            hit = re.match(r"arxiv:(\d{4})\.", m.get("source") or "")
            return int(hit.group(1)) if hit else None
        changed = []
        for slug in self.concepts if slugs is None else slugs:
            rows = [m for m in self.of(slug) if m.get("role") == "main" and month(m) is not None]
            first = min(map(month, rows), default=None)
            for m in rows:
                if m.get("kind") == "introduces" and month(m) > first:
                    self.mentions[(slug, m["review"])]["kind"] = "uses"
                    changed.append(m["review"])
        return changed

    def rename_review(self, old, new):
        """A review page was renamed: its mentions follow it, unless the new page already has its own."""
        for (c, r) in [k for k in self.mentions if k[1] == old]:
            self.mentions.setdefault((c, new), self.mentions.pop((c, r)))
        for s, c in self.concepts.items():
            if c.get("relations"):
                self._set_relations(s, [{**x, "review": new} if x.get("review") == old else x for x in c["relations"]])

    def also_as(self, old, new):
        """Know concept `old` under `new` as well: for telling the lines written from this ledger, whose links a merge
        or a rename may have rewritten since, from those added by hand."""
        if old in self.concepts:
            have = self.concepts.setdefault(new, dict(self.concepts[old]))
            if self.concepts[old].get("variant_of"):
                have.setdefault("variant_of", self.concepts[old]["variant_of"])
            for (c, r), m in [kv for kv in self.mentions.items() if kv[0][0] == old]:
                self.mentions.setdefault((new, r), m)

    def dump(self):
        rows = [{"concept": s, **c} for s, c in sorted(self.concepts.items())]
        rows += [{"mention": c, "review": r, **m} for (c, r), m in sorted(self.mentions.items())]
        return "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)


def parse(text):
    led = Ledger()
    for n, line in enumerate(text.splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except ValueError as e:
            raise LedgerError(f"{LEDGER_REL} line {n}: not JSON ({e})") from None
        if isinstance(row, dict) and isinstance(row.get("concept"), str):
            led.concepts[row.pop("concept")] = row
        elif isinstance(row, dict) and isinstance(row.get("mention"), str) and isinstance(row.get("review"), str):
            led.mentions[(row.pop("mention"), row.pop("review"))] = row
        else:
            raise LedgerError(f"{LEDGER_REL} line {n}: neither a concept nor a mention")
    return led


def load(root):
    path = os.path.join(root, LEDGER_REL)
    if not os.path.isfile(path):
        return Ledger()
    with open(path, encoding="utf-8") as f:
        return parse(f.read())


def digest(root):
    """sha1 of the ledger file as it is now, "" when there is none."""
    path = os.path.join(root, LEDGER_REL)
    if not os.path.isfile(path):
        return ""
    with open(path, "rb") as f:
        return hashlib.sha1(f.read()).hexdigest()


def aliases(root):
    """{old slug or name, lower case: slug} of meta/aliases.tsv: a merged or renamed page keeps its old name there. One
    renamed twice leads to its last name."""
    path, out = os.path.join(root, "meta", "aliases.tsv"), {}
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            for line in f:
                parts = line.strip().split("\t")
                if len(parts) >= 2 and not line.startswith("#"):
                    out[parts[0].strip().lower()] = parts[1].strip()
    for old in out:
        seen = {old}
        while out[old].lower() in out and out[old].lower() not in seen:
            seen.add(out[old].lower())
            out[old] = out[out[old].lower()]
    return out
