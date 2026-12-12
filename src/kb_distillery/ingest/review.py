"""Review profile of full-digest: a paper digested together with a reviewer's post about it.

A knowledge base opts in with kb.toml

    [digest]
    profile = "review"
    [digest.review]
    reviewer = "Ada"                       # who writes the posts: "<reviewer>'s Take", the title prefix
    title = "{reviewer} #{review} – {title}"   # optional; this is the default

A row of the series holds the paper first and the post second (`raws`). `extract` reads both, `fill` writes a
review-shaped claims.json (the reviewer's take, a practitioner summary, strict paper→concept relations), every
relation's quote is checked against the paper's text and dropped when it is not there, and `draft` writes the page
plus the idea pages its relations point at. No new LLM call: the concept choice happens in the same fill.
"""
import os
import re
import unicodedata

from kb_distillery.vault import links

DEFAULT_TITLE = "{reviewer} #{review} – {title}"
# paper→concept kinds, in display order; a kb's [edges] types must declare the ones it uses
KINDS = ("introduces", "extends", "uses", "evaluated-on", "addresses", "contradicts", "example-of")
KIND_LABELS = {"introduces": "Introduces", "extends": "Extends", "uses": "Uses", "evaluated-on": "Evaluated on",
               "addresses": "Addresses", "contradicts": "Contradicts", "example-of": "Example of"}
MAX_INTRODUCES = 2
MAX_QUESTIONS = 1            # question pages one paper may open (an `addresses` question counts)
MAX_RELATED = 3
MAX_CONTEXT_IDEAS = 150
MIN_QUOTE_WORDS = 4
PROMPT_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "review_prompt.md")
ARXIV_ID = re.compile(r"(?:arxiv\.org/(?:abs|pdf)/|arxiv:\s*)(\d{4}\.\d{4,5}|[a-z\-]+(?:\.[A-Z]{2})?/\d{7})", re.I)
DOI = re.compile(r"(?:doi\.org/|doi:\s*)(10\.\d{4,9}/[^\s\"'<>]+)", re.I)


# ---------- configuration ----------

def conf(cfg=None):
    """The kb's review settings, or None when its digest profile is not "review"."""
    if cfg is None:
        from kb_distillery.config import kb as kbconfig
        cfg = kbconfig.current()
    if cfg is None:
        return None
    d = cfg.section("digest")
    if d.get("profile") != "review":
        return None
    r = d.get("review") if isinstance(d.get("review"), dict) else {}
    return {"reviewer": str(r.get("reviewer") or "").strip(), "title": str(r.get("title") or DEFAULT_TITLE)}


def allowed_kinds(cfg=None):
    """KINDS the kb's [edges] types declare (all of them when the kb declares no edges)."""
    if cfg is None:
        from kb_distillery.config import kb as kbconfig
        cfg = kbconfig.current()
    declared = set((cfg.section("edges") if cfg else {}).get("types") or [])
    return [k for k in KINDS if not declared or k in declared]


def areas(cfg=None):
    if cfg is None:
        from kb_distillery.config import kb as kbconfig
        cfg = kbconfig.current()
    return list((cfg.section("types") if cfg else {}).get("areas") or [])


def page_title(rconf, claims):
    review = claims.get("review")
    title = claims.get("title") or ""
    if not review:
        return title
    try:
        return rconf["title"].format(reviewer=rconf.get("reviewer") or "Review", review=review, title=title).strip()
    except (KeyError, IndexError, ValueError) as e:
        raise ValueError(f"kb.toml [digest.review] title {rconf['title']!r}: only {{reviewer}}, {{review}} and "
                         f"{{title}} are known ({e})") from None


def source_id(claims):
    """`arxiv:<id>` or `doi:<doi>` from the claims' url (the shared source record's key); "" when neither."""
    for field in (claims.get("url") or "", claims.get("source_url") or ""):
        m = ARXIV_ID.search(field)
        if m:
            return "arxiv:" + m.group(1)
        m = DOI.search(field)
        if m:
            return "doi:" + m.group(1).rstrip(".")
    return ""


# ---------- the text the model reads ----------

def paper_pages(raw_path):
    """The paper's text page by page: the stored transcript when every page is in the parsed store, else the PDF's
    own text layer; [] when neither."""
    from kb_distillery.ingest import extract
    root = extract.kb_root_of(raw_path)
    if root is not None and str(raw_path).lower().endswith(".pdf"):
        from kb_distillery import parse
        if parse.enabled():
            from kb_distillery.parse import store
            proot = store.parsed_root(root)
            if os.path.isdir(proot):
                with open(raw_path, "rb") as f:
                    sha = store.sha1_bytes(f.read())
                m = store.read_manifest(proot, sha)
                if m and m.get("pages"):
                    recs = [store.read_page(proot, sha, n) for n in range(1, m["pages"] + 1)]
                    if all(r and r.get("markdown") for r in recs):
                        return [r["markdown"].strip() for r in recs]
    from kb_distillery.storage import pdf
    if not str(raw_path).lower().endswith(".pdf") or not pdf.available():
        return []
    doc = pdf.PdfDoc(raw_path)
    try:
        return [extract.clean_text(doc.page_text(i)) for i in range(doc.page_count)]
    finally:
        doc.close()


def source_text(pages, post_text, reviewer):
    paper = "\n\n".join(f"[page {i}]\n{p}" for i, p in enumerate(pages, 1))
    who = f"{reviewer}'s review" if reviewer else "The review"
    return (f"{paper}\n\n# {who} of this paper (the series post; may be in another language)\n\n{post_text}"
            if post_text else paper)


def context_block(rconf, cfg=None, wiki_dir=None, paper_text=""):
    """The kb's areas and its existing ideas (slug, title, one line), most relevant first, for the fill prompt."""
    if wiki_dir is None:
        from kb_distillery.config.paths import vault_root
        wiki_dir = os.path.join(vault_root(), "wiki")
    ideas = existing_ideas(wiki_dir)
    words = set(_words(paper_text[:6000]))
    ideas.sort(key=lambda t: -len(words & set(_words(t[1] + " " + t[2]))))
    lines = [f"- {slug}: {title}" + (f" — {desc}" if desc else "") for slug, title, desc in ideas[:MAX_CONTEXT_IDEAS]]
    a = areas(cfg)
    return ("Areas of this knowledge base (pick one to three for `areas`): " + (", ".join(a) or "none declared")
            + "\n\nIdeas already in this knowledge base (reuse a slug when the paper means that idea):\n"
            + ("\n".join(lines) if lines else "(none yet)"))


def existing_ideas(wiki_dir):
    """[(slug, title, description)] of the idea pages."""
    from kb_distillery.vault import frontmatter
    out = []
    if not os.path.isdir(wiki_dir):
        return out
    for fn in sorted(os.listdir(wiki_dir)):
        if not fn.endswith(".md"):
            continue
        with open(os.path.join(wiki_dir, fn), encoding="utf-8") as f:
            text = f.read()
        fm = frontmatter.parse(text)[0] or {}
        if fm.get("type") != "idea":
            continue
        slug = fn[:-3]
        out.append((slug, links.title_of(text, slug), str(fm.get("description") or "").strip()))
    return out


def _words(s):
    return [w for w in re.findall(r"[a-z][a-z0-9\-]{3,}", s.lower())]


# ---------- the claims template ----------

def template(raw_rel, raws):
    return {
        "raw": raw_rel,
        "raws": list(raws),
        "title": "", "authors": [], "year": None, "url": "", "citekey": "",
        "review": None, "review_date": "", "co_reviewers": [],
        "take": {"verdict": "", "liked": [], "doubts": [], "own_work": []},
        "in_short": "", "problem": "", "method": "",
        "results": [], "results_table": [{"benchmark": "", "setup": "", "base": "", "result": ""}],
        "drivers": [], "limitations": [], "recommendations": [],
        "areas": [],
        "relations": [{"kind": "", "to": "", "quote": "", "note": ""}],
        "new_ideas": [{"slug": "", "name": "", "definition": "", "broader": "", "area": ""}],
        "related": [{"from": "", "to": "", "note": ""}],
        "findings": [{"idea": "", "finding": "", "stance": "supports", "quote": ""}],
        "open_questions": [],
        "concepts": [],
    }


def prompt_instructions(rconf, kinds, context):
    with open(PROMPT_FILE, encoding="utf-8") as f:
        text = f.read()
    who = rconf.get("reviewer") or "the reviewer"
    return (text.replace("{reviewer}", who).replace("{kinds}", ", ".join(kinds))
            .replace("{max_introduces}", str(MAX_INTRODUCES)).replace("{max_questions}", str(MAX_QUESTIONS))
            + "\n\n" + context)


# ---------- checking the model's relations against the paper ----------

_DASHES = dict.fromkeys(map(ord, "\u2010\u2011\u2012\u2013\u2014\u2212"), "-")
_QUOTES = {ord("\u2018"): "'", ord("\u2019"): "'", ord("\u201c"): '"', ord("\u201d"): '"'}


def norm(s):
    """Lower case, one space, no markup: what two copies of the same sentence share after PDF conversion."""
    s = unicodedata.normalize("NFKC", s or "").translate(_DASHES).translate(_QUOTES).lower()
    s = re.sub(r"\[(!!?)\]\(mark:[^)]*\)", " ", s)                    # parse marks
    s = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", s)                        # figures
    s = re.sub(r"\\(?:textsc|textbf|textit|emph|mathrm|mathbf|text)\s*", "", s)
    s = re.sub(r"[`*_${}\\^~|]", "", s)
    s = re.sub(r"-\s*\n\s*", "", s)                                     # hyphenated line breaks
    s = re.sub(r"[^\w%.,;:'\"()/+=<>-]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def find_page(quote, pages, normed=None):
    """1-based page holding the quote (it may run over into the next page), None when the paper does not hold it.
    `normed`: the pages already passed through norm()."""
    q = norm(re.sub(r"\s+", " ", quote or "")).strip(" .,;:\"'")
    if len(q.split()) < MIN_QUOTE_WORDS:
        return None
    normed = normed if normed is not None else [norm(p) for p in pages]
    for i, p in enumerate(normed):
        if q in p:
            return i + 1
    for i in range(len(normed) - 1):                                    # a quote running over a page break
        if q in normed[i] + " " + normed[i + 1]:
            return i + 1
    return None


def check(claims, pages, kinds, known=None):
    """Keep the relations and findings whose quote the paper holds (page set from where it was found); cap introduces
    and questions; a contradicts without a note is dropped. `known`: the kb's page slugs — when given, a relation
    target must be one of them or a new idea with a definition, and a finding's idea must be a kept target or known.
    Returns (claims, dropped) — dropped: [reason]."""
    dropped = []
    kept = []
    seen = set()
    introduces = 0
    normed = [norm(p) for p in pages]
    new_ideas = {}
    for i in claims.get("new_ideas") or []:
        if isinstance(i, dict) and isinstance(i.get("definition"), str) and i["definition"].strip():
            sl = concept_slug(i.get("slug") or i.get("name") or "")
            if sl:
                new_ideas[sl] = dict(i, broader=ref_slug(i.get("broader") or "", known) if i.get("broader") else "")
    for sl, i in new_ideas.items():                         # an idea is never its own broader, nor its broader's
        b = i["broader"]
        if b == sl or (b in new_ideas and new_ideas[b]["broader"] == sl and b < sl):
            i["broader"] = ""
    for r in claims.get("relations") or []:
        if not isinstance(r, dict) or not isinstance(r.get("kind"), str) or not isinstance(r.get("to"), str):
            continue
        kind = r["kind"].strip()
        to = question_slug(r["to"]) if kind == "addresses" else ref_slug(r["to"], known)
        if not to or to == "q-":
            dropped.append(f"{kind} {r['to']!r}: no English name to make a page of")
            continue
        if kind not in kinds:
            dropped.append(f"{kind} {to}: kind not allowed")
            continue
        if kind == "contradicts" and not (r.get("note") or "").strip():
            dropped.append(f"contradicts {to}: no reason given")
            continue
        if known is not None and kind != "addresses" and to not in known and to not in new_ideas:
            dropped.append(f"{kind} {to}: neither in the kb nor defined as a new idea")
            continue
        page = find_page(r.get("quote") or "", pages, normed)
        if page is None:
            dropped.append(f"{kind} {to}: quote not found in the paper")
            continue
        if (kind, to) in seen:
            continue
        if kind == "addresses" and any(k["kind"] == "addresses" for k in kept):
            dropped.append(f"addresses {to}: over {MAX_QUESTIONS} per paper")
            continue
        if kind == "introduces":
            if introduces >= MAX_INTRODUCES:
                dropped.append(f"introduces {to}: over {MAX_INTRODUCES}")
                continue
            introduces += 1
        seen.add((kind, to))
        kept.append({"kind": kind, "to": to, "quote": r["quote"].strip(), "page": page,
                     **({"note": r["note"].strip()} if (r.get("note") or "").strip() else {}),
                     **({"question": r["to"].strip()} if kind == "addresses" else {})})
    claims["relations"] = kept
    targets = {r["to"] for r in kept}
    claims["new_ideas"] = [dict(i, slug=sl) for sl, i in new_ideas.items() if sl in targets]
    findings = []
    for f in claims.get("findings") or []:
        if not isinstance(f, dict) or not isinstance(f.get("finding"), str) or not f["finding"].strip() \
                or not isinstance(f.get("idea"), str) or not ref_slug(f["idea"], known):
            continue
        idea = ref_slug(f["idea"], known)
        if known is not None and idea not in targets and idea not in known:
            dropped.append(f"finding on {f['idea']}: no such idea")
            continue
        page = find_page(f.get("quote") or "", pages, normed)
        if page is None:
            dropped.append(f"finding on {f['idea']}: quote not found in the paper")
            continue
        findings.append({"idea": idea, "finding": f["finding"].strip(), "page": page,
                         "stance": "contradicts" if f.get("stance") == "contradicts" else "supports",
                         "quote": f["quote"].strip()})
    claims["findings"] = findings
    asked = [r["question"] for r in kept if r["kind"] == "addresses"]
    raised = [q for q in claims.get("open_questions") or [] if isinstance(q, str) and q.strip()][:MAX_QUESTIONS]
    claims["open_questions"] = (asked or raised)[:MAX_QUESTIONS]          # map links or creates their q- pages
    related, pairs = [], set()
    concepts = {k["to"] for k in kept if k["kind"] != "addresses"}
    for r in claims.get("related") or []:
        if not isinstance(r, dict) or not all(isinstance(r.get(k), str) for k in ("from", "to", "note")):
            continue
        a, b, note = ref_slug(r["from"], known), ref_slug(r["to"], known), " ".join(r["note"].split())
        if not a or not b or a == b or not note or frozenset((a, b)) in pairs:
            continue
        if a not in concepts or (b not in concepts and (known is None or b not in known)):
            dropped.append(f"related {a} – {b}: an end is neither this paper's concept nor in the kb")
            continue
        if len(related) >= MAX_RELATED:
            break
        pairs.add(frozenset((a, b)))
        related.append({"from": a, "to": b, "note": note})
    claims["related"] = related
    claims["results_table"] = [row for row in claims.get("results_table") or []
                               if isinstance(row, dict) and (row.get("benchmark") or "").strip()]
    # map turns `concepts` into links / new pages: the relation targets, then the areas
    claims["concepts"] = list(dict.fromkeys([*(claims.get("areas") or []),
                                             *[r["to"] for r in kept if r["kind"] != "addresses"]]))
    if not claims.get("results"):
        claims["results"] = [claims.get("in_short") or claims.get("problem") or claims.get("title") or "—"]
    claims["method"] = claims.get("method") or ""
    return claims, dropped


def question_slug(text):
    """The q- slug map gives a question (kb_distillery.ingest.map._match_questions)."""
    return "q-" + re.sub(r"[^a-z0-9]+", "-", str(text).lower().strip()).strip("-")[:60].rstrip("-")


def ref_slug(s, known=None):
    """A slug the model wrote for a page: an existing page's slug as it is, else a new concept's `concept_slug`."""
    sl = slugify(s)
    return sl if known is not None and sl in known else concept_slug(s)


def concept_slug(s):
    """A bare concept slug: a name that starts with a page-type prefix (`video-`, `paper-`, `q-` …) moves that word to
    the end (`video-models-x` → `models-x-video`), since the prefix would claim another page type."""
    from kb_distillery.vault.schema import RESERVED_PREFIXES
    sl = slugify(s)
    owner = next((p for p in sorted(RESERVED_PREFIXES, key=len, reverse=True) if sl.startswith(p)), None)
    if owner and len(sl) > len(owner):
        sl = f"{sl[len(owner):]}-{owner.rstrip('-')}"
    return sl


def slugify(s):
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


# ---------- pages ----------

def _yaml_str(s):
    s = str(s).replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ")
    return f'"{s}"'


def _flow_item(s):
    """A name safe inside a flow list `[a, b]`: no comma, colon or brackets."""
    return re.sub(r"\s+", " ", re.sub(r"[,:\[\]{}#]", " ", str(s))).strip()


def _ul(items):
    return "\n".join(f"- {x}" for x in items if str(x).strip())


def _relations_yaml(relations):
    if not relations:
        return ""
    rows = []
    for r in relations:
        note = r.get("note") or ""
        rows.append("  - {to: %s, kind: %s%s}" % (r["to"], r["kind"], f", note: {_yaml_str(note)}" if note else ""))
    return "relations:\n" + "\n".join(rows) + "\n"


def render_paper(rconf, claims, plan, known, figures_md=""):
    """The review page: frontmatter, the reviewer's take, a divider, the paper in practitioner sections."""
    title = page_title(rconf, claims)
    reviewer = rconf.get("reviewer") or "Reviewer"
    raws = plan.get("raws") or [claims["raw"]]
    hub = plan.get("hub")
    authors = claims.get("authors") or []
    src = source_id(claims)
    fm = ["type: paper", "layer: source"]
    if hub:
        fm.append(f"{'series' if hub.startswith('series-') else 'course'}: {hub}")
    fm += [f"authors: [{', '.join(_flow_item(a) for a in authors)}]",
           f"year: {claims.get('year') or ''}",
           f"area: [{', '.join(plan.get('areas_resolved') or [])}]",
           "maturity: digested", f"depth: {plan.get('depth') or 'full'}",
           "raw: " + (raws[0] if len(raws) == 1 else "[" + ", ".join(raws) + "]")]
    if claims.get("review"):
        fm.append(f"review: {claims['review']}")
    if claims.get("review_date"):
        fm.append(f"review_date: {claims['review_date']}")
    if claims.get("co_reviewers"):
        fm.append(f"co_reviewers: [{', '.join(_flow_item(a) for a in claims['co_reviewers'])}]")
    if src:
        fm.append(f"source: {src}")
    fm += [f"citekey: {claims.get('citekey') or ''}", f"url: {claims.get('url') or ''}"]
    head = "---\n" + "\n".join(fm) + "\n" + _relations_yaml(claims.get("relations")) + "---\n"

    take = claims.get("take") or {}
    t = [f"## {reviewer}'s Take", ""]
    if take.get("verdict"):
        t += [take["verdict"], ""]
    for label, key in (("Liked", "liked"), ("Doubts", "doubts"), ("From their own work", "own_work")):
        if take.get(key):
            t += [f"**{label}**", "", _ul(take[key]), ""]
    hub_line = (f"> Row {plan.get('hub_row')} of {links.page_link(hub, known)}\n\n" if hub else "")

    sec = []
    n = 0

    def add(heading, body):
        nonlocal n
        if body and body.strip():
            n += 1
            sec.append(f"## {n:02d} {heading}\n\n{body.strip()}\n")

    add("In short", claims.get("in_short") or "")
    add("Problem", claims.get("problem") or "")
    add("Core idea", claims.get("method") or "")
    table = claims.get("results_table") or []
    res = ""
    if table:
        res = "| Benchmark | Setup | Base | Result |\n|---|---|---|---|\n" + "\n".join(
            "| " + " | ".join(str(row.get(k) or "–").replace("|", "/") for k in ("benchmark", "setup", "base", "result")) + " |"
            for row in table)
    extra = [r for r in claims.get("results") or [] if r and r != claims.get("in_short")]
    if extra:
        res = (res + "\n\n" if res else "") + _ul(extra)
    add("Results", res)
    add("What drives the gain", _ul(claims.get("drivers") or []))
    add("Limitations", _ul(claims.get("limitations") or []))
    add("Reference and Recommendations", _ul(claims.get("recommendations") or []))
    add("Concepts", concepts_block(claims.get("relations") or [], known, plan))
    add("Open questions", _ul(questions_links(plan, known)))
    body = (f"{head}\n# {title}\n\n{hub_line}" + "\n".join(t).rstrip() + "\n\n---\n\n" + "\n".join(sec) + figures_md)
    return body


def concepts_block(relations, known, plan):
    created = {c["slug"]: c.get("mention") or c["slug"] for c in plan.get("create_concepts") or []}
    rows = []
    for kind in KINDS:
        rs = [r for r in relations if r["kind"] == kind]
        if not rs:
            continue
        items = []
        for r in rs:
            label = known.get(r["to"]) or created.get(r["to"]) or r["to"]
            note = f" — {r['note']}" if r.get("note") else ""
            items.append(f"{links.link(r['to'], label)}{note} · “{r['quote']}” (p. {r['page']})")
        rows.append(f"**{KIND_LABELS[kind]}:** " + "; ".join(items))
    return "\n\n".join(rows)


def questions_links(plan, known):
    out = []
    for q in plan.get("question_updates") or []:
        slug = q.get("slug")
        if slug:
            out.append(links.link(slug, known.get(slug) or q.get("text") or slug))
    return out


def idea_page(slug, idea, area_slugs, paper_slug, paper_title, relations, findings, existing_text=None, known=None,
              home_area=None):
    """A new idea page, or the existing one with this paper's lines added under ## Papers (and its findings).
    `relations`: this paper's relations to the idea (one or several kinds)."""
    known = known or {}
    if isinstance(relations, dict):
        relations = [relations]
    plines = [f"- {KIND_LABELS[r['kind']]}: {links.link(paper_slug, paper_title)} — “{r['quote']}” (p. {r['page']})"
              for r in relations]
    flines = [f"- {f['finding']} — {links.link(paper_slug, paper_title)} {f['stance']}: “{f['quote']}” (p. {f['page']})"
              for f in findings]
    if existing_text is not None:
        text = _add_lines(existing_text, "Papers", plines) if plines else existing_text
        if flines:
            text = _add_lines(text, "What papers found", flines)
        return text
    name = (idea or {}).get("name") or slug.replace("-", " ").capitalize()
    definition = ((idea or {}).get("definition") or "").strip()
    broader = (idea or {}).get("broader") or ""
    broader = "" if broader == slug else broader
    areas_fm = [home_area] if home_area else area_slugs[:3]
    fm = ["type: idea", "layer: concept", f"area: [{', '.join(areas_fm)}]", "maturity: seed"]
    if broader and broader in known:
        fm.append(f"broader: [{broader}]")
    out = "---\n" + "\n".join(fm) + "\n---\n\n" + f"# {name}\n\n"
    if definition:
        out += f"**One-liner:** {definition}\n\n"
    if broader and broader in known:
        out += f"Part of {links.link(broader, known[broader])}.\n\n"
    if home_area:
        from kb_distillery.vault.schema import TOPIC_PREFIX
        theme = f"{TOPIC_PREFIX}{home_area}"
        out += f"Area: {links.link(theme, known.get(theme) or home_area.replace('-', ' ').capitalize())}\n\n"
    out += "## Papers\n\n" + "\n".join(plines) + "\n"
    if flines:
        out += "\n## What papers found\n\n" + "\n".join(flines) + "\n"
    return out


def stage_lines(staging, wiki_dir, slug, heading, lines, only_type=None):
    """Add lines under `## heading` of a page, staged copy first, else the wiki's; written to staging. False when the
    page does not exist (or is not of `only_type`)."""
    from kb_distillery.vault import frontmatter
    staged, wiki = os.path.join(staging, f"{slug}.md"), os.path.join(wiki_dir, f"{slug}.md")
    src = staged if os.path.isfile(staged) else wiki if os.path.isfile(wiki) else None
    if src is None:
        return False
    with open(src, encoding="utf-8") as f:
        text = f.read()
    if only_type and (frontmatter.parse(text)[0] or {}).get("type") != only_type:
        return False
    new = _add_lines(text, heading, lines)
    if new != text:
        with open(staged, "w", encoding="utf-8") as f:
            f.write(new)
    return True


def _add_lines(text, heading, new_lines):
    """Append lines under `## heading` (created before ## My notes or at the end); a line already there is not repeated."""
    m = re.search(rf"^## {re.escape(heading)}[ \t]*$", text, re.M)
    if m:
        nxt = re.search(r"^## ", text[m.end():], re.M)
        end = m.end() + (nxt.start() if nxt else len(text) - m.end())
        block = text[m.end():end]
        add = "".join(f"{x}\n" for x in new_lines if x not in block)
        if not add:
            return text
        kept = block.strip("\n")
        block = "\n\n" + (kept + "\n" if kept else "") + add + ("\n" if nxt else "")
        return text[:m.end()] + block + text[end:]
    section = f"## {heading}\n\n" + "\n".join(new_lines) + "\n\n"
    notes = re.search(r"^## My notes\s*$", text, re.M)
    if notes:
        return text[:notes.start()] + section + text[notes.start():]
    return text.rstrip("\n") + "\n\n" + section.rstrip("\n") + "\n"


# ---------- extract --fill for the review profile ----------

def applies(session, raw_path):
    """The review path is for a row of a paper (a PDF) followed by the reviewer's post; anything else digests as usual."""
    raws = (session.get("scope") or {}).get("raws") or [session.get("raw")]
    return str(raw_path).lower().endswith(".pdf") and len(raws) >= 2


def run_extract(session, sdir, raw_path, root, fill, backend, model, effort, max_tokens):
    """extract for a review row: writes extracted.text (paper pages + the post) and, with `fill`, a checked
    claims.json → exit code. A filled claims.json is never replaced."""
    import json
    import sys
    from kb_distillery.ingest import extract
    from kb_distillery.ingest.schemas import validate_claims
    rconf = conf()
    scope = session.get("scope") or {}
    raws = scope.get("raws") or [session["raw"]]
    pages = paper_pages(raw_path)
    post = ""
    for rel in raws[1:]:
        p = os.path.join(root, rel)
        if os.path.isfile(p) and os.path.splitext(p)[1].lower() in extract.TEXT_EXTS:
            post = extract.text_clip(p) or ""
            break
    text = source_text(pages, post, rconf.get("reviewer"))
    with open(os.path.join(sdir, "extracted.text"), "w", encoding="utf-8") as f:
        f.write(text)
    print(f"wrote extracted.text ({len(pages)} paper page(s), post {'found' if post else 'missing'})")
    claims_path = os.path.join(sdir, "claims.json")
    tpl = template(session["raw"], raws)
    if os.path.isfile(claims_path):
        with open(claims_path, encoding="utf-8") as f:
            claims = json.load(f)
        if not extract.is_template(claims):
            validate_claims(claims)
            print(f"claims.json valid ({claims.get('title', '?')})")
            return 0
    if not fill:
        with open(claims_path, "w", encoding="utf-8") as f:
            json.dump(tpl, f, indent=2, ensure_ascii=False)
            f.write("\n")
        print(f"claims template at {claims_path} — fill it (extract --fill), then run extract again")
        return 0
    if not pages:
        print("fill: the paper has no text — no transcript and no text layer", file=sys.stderr)
        return 1
    from kb_distillery import llm
    kinds = allowed_kinds()
    instructions = prompt_instructions(rconf, kinds, context_block(rconf, paper_text=text))
    prompt = extract.FILL_PROMPT.format(instructions=instructions, template=json.dumps(tpl, indent=2, ensure_ascii=False),
                                        text=text.replace("</source", "‹/source"))
    r = llm.ask(prompt, backend=backend, model=model, effort=effort, max_tokens=max_tokens)
    where = f"{r.backend}, {r.model}, ${r.usd:.4f}"
    got = llm.json_object(r.text) if r.text else None
    if got is None or r.error:
        draft = os.path.join(sdir, "claims.draft.json")
        with open(draft, "w", encoding="utf-8") as f:
            json.dump(got or {"reply": r.text}, f, indent=2, ensure_ascii=False)
        print(f"fill failed ({where}): {r.error or 'the reply holds no JSON object'} — draft at {draft}", file=sys.stderr)
        return 1
    claims = {**got, "raw": session["raw"], "raws": raws}
    from kb_distillery.ingest.paths import wiki_slugs
    claims, dropped = check(claims, pages, kinds, known=wiki_slugs())
    try:
        validate_claims(claims)
    except ValueError as e:
        draft = os.path.join(sdir, "claims.draft.json")
        with open(draft, "w", encoding="utf-8") as f:
            json.dump(claims, f, indent=2, ensure_ascii=False)
        print(f"fill rejected ({where}): {e} — draft at {draft}", file=sys.stderr)
        return 1
    with open(claims_path, "w", encoding="utf-8") as f:
        json.dump(claims, f, indent=2, ensure_ascii=False)
        f.write("\n")
    with open(os.path.join(sdir, "relations.dropped.json"), "w", encoding="utf-8") as f:
        json.dump(dropped, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"claims.json filled ({where}): {claims['title']} — {len(claims['relations'])} relation(s) kept, "
          f"{len(dropped)} dropped, {len(claims['findings'])} finding(s)")
    return 0
