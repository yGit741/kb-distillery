"""Render wiki markdown into session staging/ from claims + plan."""
import json
import re
import os
import sys

from kb_distillery.config import pages as page_conventions
from kb_distillery.vault import frontmatter, links
from kb_distillery.vault.schema import TOPIC_PREFIX, TOPIC_SLUGS
from kb_distillery.lint.lint import QUESTION_TITLE_MAX

from .fm_merge import merge_frontmatter
from .paths import ROOT, session_dir, load_session, wiki_titles, resolve_wikilink_slug
from .schemas import validate_claims, validate_plan


def _theme_areas(areas):
    out = []
    for a in areas or []:
        bare = a[6:] if isinstance(a, str) and a.startswith("theme-") else a
        if bare in TOPIC_SLUGS and bare not in out:
            out.append(bare)
    return out[:5]


def _equations_block(equations):
    lines = []
    for eq in equations:
        latex = eq.get("latex", "").strip()
        if not latex:
            continue
        label = eq.get("label", "")
        if label:
            lines.append(f"**{label}:**")
        mark = (eq.get("mark") or "").strip()                       # an unsettled formula keeps its mark link
        if "\n" in latex or len(latex) > 80:
            lines.append(f"$${latex}$$")
            if mark:
                lines += ["", mark]
        else:
            lines.append(f"${latex}$" + (f" {mark}" if mark else ""))
        vars_ = eq.get("variables") or {}
        if vars_:
            vline = ", ".join(f"${k}$: {v}" for k, v in vars_.items())
            lines.append(f"Variables: {vline}")
        lines.append("")
    return "\n".join(lines) if lines else "—"


_FENCE = re.compile(r"(```.*?```|~~~.*?~~~)", re.S)
_MATH = re.compile(r"(\$\$.+?\$\$|\$[^$\n]+?\$)", re.S)
_CODE = re.compile(r"(`[^`\n]+`)")
_TEX_QUOTES = [                                                           # before code spans are set aside: `x' is no code
    (re.compile(r"``"), "\u201c"),                                        # ``quoted'' -> curly quotes, each side
    (re.compile(r"''"), "\u201d"),                                        # on its own: maths may sit between them
    (re.compile(r"`([^`'\n]+)'"), "\u2018\\1\u2019"),                     # `single' (a backtick closed by a quote)
]
_TEX_PROSE = [
    (re.compile(r"\\(?:emph|textit)\{([^{}]*)\}"), r"*\1*"),
    (re.compile(r"\\textbf\{([^{}]*)\}"), r"**\1**"),
    (re.compile(r"(?<=\w)~(?=[\w(])"), " "),                              # Theorem~3.2: TeX's tie
    (re.compile(r"(?<=\w)---(?=\w)"), "\u2014"),
    (re.compile(r"(?<=\w)--(?=\w)"), "\u2013"),                         # Goldreich--Levin
    (re.compile(r"(?<=\w )--(?= \w)"), "\u2013"),                         # a spaced dash between words: T -- with
]


def _sub_all(rules, text: str) -> str:
    for pat, rep in rules:
        text = pat.sub(rep, text)
    return text


def _tex_prose(text: str) -> str:
    """TeX prose markup a model copied from a book (``quotes'', `quotes', \\emph{..}, \\textbf{..}, ~, --) as the
    Markdown it means. Maths (`$..$`, `$$..$$`), fenced code and `code` spans are left as they are, and a table's
    `| --- |` row too. A renderer would show the TeX raw, or read `` as code."""
    out = []
    for i, block in enumerate(_FENCE.split(text or "")):
        if i % 2:
            out.append(block)
            continue
        for j, part in enumerate(_MATH.split(block)):
            if j % 2:
                out.append(part)
                continue
            for k, bit in enumerate(_CODE.split(_sub_all(_TEX_QUOTES, part))):
                out.append(bit if k % 2 else _sub_all(_TEX_PROSE, bit))
    return "".join(out)


def _exercises_block(claims):
    """`## Exercises` (a book part's exercises, in full) and `## Notes and references`, each only when claims has it."""
    out = []
    rows = [x for x in claims.get("exercises") or [] if (x.get("statement") or "").strip()]
    if rows:
        out.append("## Exercises\n")
        for x in rows:
            label = str(x.get("label") or "").strip()
            statement = _tex_prose(re.sub(r"(?m)^[ \t]*#{1,6}[ \t]+", "", x["statement"].strip()))
            out.append((f"**{label}.** " if label else "") + statement + "\n")
    if (claims.get("notes") or "").strip():
        notes = _tex_prose(re.sub(r"(?m)^[ \t]*#{1,6}[ \t]+(.*)$", r"**\1**", claims["notes"].strip()))     # no headings of its own
        out.append("## Notes and references\n\n" + notes + "\n")
    return ("\n".join(out) + "\n") if out else ""


def _figures_block(figs):
    """`## Figures`: every figure of a transcribed source, in page order, with its caption and what it shows. Written
    from the parse store (`figures.json` in the session), not by the model, so no figure is left out."""
    rows = [f for f in figs or [] if f.get("ref")]
    if not rows:
        return ""
    out = ["## Figures\n"]
    for f in rows:
        label = (f.get("label") or "Figure").replace("]", ")").replace("[", "(")
        out.append(f"![{label}]({f['ref']})\n")
        cap = " ".join((f.get("caption") or "").split())
        out.append((cap if cap else f"*{label}, page {f.get('page')} (no printed caption)*") + "\n")
        desc = " ".join((f.get("description") or "").split())
        if desc:
            out.append(f"*What it shows (described from the image):* {desc}\n")
    return "\n".join(out) + "\n"


def _session_figures(sdir):
    try:
        with open(os.path.join(sdir, "figures.json"), encoding="utf-8") as f:
            data = json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return []
    return data if isinstance(data, list) else []


def _title_yaml(title):
    """`title: "…"` plus its newline, or '' when the title is the `# ` heading the page is written with."""
    line = frontmatter.title_line(title)
    return line + "\n" if line else ""


def question_name(text, limit=QUESTION_TITLE_MAX):
    """The H1 of a q- stub: the question's short name. Lint caps it at QUESTION_TITLE_MAX chars, so a long
    `open_questions` sentence is clipped at a word boundary — the full statement goes in `## Question`."""
    text = " ".join(str(text).split())
    if len(text) <= limit:
        return text
    cut = text[:limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:")
    return cut + "…"


def run_draft(sha):
    session = load_session(sha)
    sdir = session_dir(sha)

    with open(os.path.join(sdir, "claims.json"), encoding="utf-8") as f:
        claims = json.load(f)
    with open(os.path.join(sdir, "plan.json"), encoding="utf-8") as f:
        plan = json.load(f)
    validate_plan(plan)
    from kb_distillery.ingest import review
    rconf = review.conf()
    if rconf is not None and (isinstance(claims.get("take"), dict) or "mentions" in claims):     # a paper digested with its reviewer's post
        return _draft_review(sha, session, sdir, claims, plan, rconf)
    validate_claims(claims, page_type=plan["type"])

    slug = plan["wiki_slug"]
    known = wiki_titles()
    self_title = links.shown_title(claims.get("title") or slug)
    existing = None                       # deepening a page in place: its frontmatter survives (merge below)
    existing_path = os.path.join(ROOT, "wiki", f"{slug}.md")
    if os.path.isfile(existing_path):
        with open(existing_path, encoding="utf-8") as f:
            existing = f.read()
    areas = _theme_areas(plan.get("areas") or claims.get("concepts", []))
    if not areas:
        areas = [] if existing else ["learning-theory"]     # never file an existing page under a guessed topic
    link_slugs = plan.get("link_slugs") or list((plan.get("link_existing") or {}).values())
    area_links = [s for a in areas if (s := resolve_wikilink_slug(a, known))]
    related = list(dict.fromkeys([*link_slugs, *(plan.get("link_existing") or {}).values(), *area_links]))[:8]
    concepts_links = ", ".join(links.page_link(s, known) for s in related[:5])

    results = claims.get("results") or []
    main_result = results[0] if results else ""
    extra_results = "\n".join(f"- {r}" for r in results[1:])

    year = claims.get("year") or ""
    authors = claims.get("authors") or []
    authors_yaml = "[" + ", ".join(authors) + "]" if authors else "[]"

    person = plan.get("person") or claims.get("person")
    recommended_by = f"[{person}]" if person else "[]"
    links_person = f"- Person: {links.page_link(person, known)}\n" if person else ""

    digestion = plan.get("depth") or session.get("depth") or "full"
    paper_status = "digested" if digestion in ("easy", "full", "deep") else "to-read"     # listed → to-read
    raws = plan.get("raws") or [claims["raw"]]
    raw_field = raws[0] if len(raws) == 1 else "[" + ", ".join(raws) + "]"

    title_fm = _title_yaml(claims["title"])
    draft_fm = "status: draft\n" if digestion == "listed" else ""             # OKF lifecycle: a listed stub is a draft
    scope = session.get("scope") or {}
    book = plan.get("book") if plan.get("type") == "part" else None
    if book:
        a, b = scope["pages"]
        section = (scope.get("label") or "").replace("#", "").replace(":", " –")
        head = (f"type: part\nlayer: source\n{title_fm}book: {book}\n", f"section: {section}\nsection_pages: {a}-{b}\n",
                f"\n> Part of {links.page_link(book, known)} · pp. {a}–{b} · {section}\n")
        plan["areas_resolved"] = areas
    elif plan.get("hub"):
        hub_key = "series" if plan["hub"].startswith("series-") else "course"
        head = (f"type: {plan.get('type') or 'paper'}\nlayer: source\n{title_fm}{hub_key}: {plan['hub']}\n", "",
                f"\n> Row {plan.get('hub_row')} of {links.page_link(plan['hub'], known)}\n")
    else:
        head = (f"type: {plan.get('type') or 'paper'}\nlayer: source\n{title_fm}", "", "")

    body = f"""---
{head[0]}authors: {authors_yaml}
year: {year}
area: [{", ".join(areas)}]
maturity: {paper_status}
{draft_fm}depth: {digestion}
raw: {raw_field}
{head[1]}citekey: {claims.get("citekey") or ""}
url: {claims.get("url") or ""}
recommended_by: {recommended_by}
discussed_with: []
---

# {claims["title"]}
{head[2]}
**Problem:** {claims["problem"]}

**Main result:** {main_result}

## Setup & assumptions

{claims.get("method", "")}

## Proof idea (sketch only)

{extra_results}

## Key equations

{_equations_block(claims.get("equations", []))}

## {page_conventions.takeaways_heading()}

- {results[-1] if len(results) > 1 else main_result}
- Concepts: {concepts_links}

{_figures_block(_session_figures(sdir))}{_exercises_block(claims)}## Links out

- Concepts: {concepts_links}
{links_person}"""

    if existing:
        body = merge_frontmatter(existing, body)

    staging = os.path.join(sdir, "staging")
    os.makedirs(staging, exist_ok=True)
    out = os.path.join(staging, f"{slug}.md")
    with open(out, "w", encoding="utf-8") as f:
        f.write(body)

    preview = os.path.join(sdir, "draft.md")
    with open(preview, "w", encoding="utf-8") as f:
        f.write(body)

    _write_question_stubs(plan, staging, slug, self_title, areas)

    with open(os.path.join(sdir, "plan.json"), "w", encoding="utf-8") as f:
        json.dump(plan, f, indent=2)
        f.write("\n")

    print(f"draft → staging/{slug}.md")
    return out


def _write_question_stubs(plan, staging, slug, self_title, areas):
    """q- stubs for the plan's new questions, each linking back to the page that raised it."""
    for q in plan.get("question_updates", []):
        if q.get("action") != "create":
            continue
        qslug = q["slug"]
        qfile = f"{qslug}.md"
        qpath = os.path.join(staging, qfile)
        if os.path.isfile(qpath):
            continue
        qbody = f"""---
type: question
layer: concept
{_title_yaml(question_name(q.get("text") or qslug))}area: [{", ".join(areas[:3])}]
maturity: open
priority: med
discussed_with: []
---

# {question_name(q.get("text") or qslug)}

## Question

{q.get("text", "")}

## Why I care

Spawned during ingest of {links.link(slug, self_title)}.

## What I know so far
-

## Hypotheses
-

## Papers / concepts to read
- {links.link(slug, self_title)}
"""
        with open(qpath, "w", encoding="utf-8") as f:
            f.write(qbody)
        q["staging_file"] = qfile


def _draft_review(sha, session, sdir, claims, plan, rconf):
    """The review profile's draft (kb_distillery.ingest.review): the review page, the ledger with this review's
    mentions, and the pages of the concepts it touches. A concept that now has enough reviews gets its page, and the
    earlier reviews that named it get their link to it."""
    from kb_distillery.ingest import concept_pages, review
    from kb_distillery.vault import concepts as ledger_mod
    validate_claims(claims)
    if "mentions" not in claims:
        raise ValueError("claims.json was filled for an older page layout: run extract --fill again")
    if not claims.get("checked"):
        raise ValueError("claims.json is not checked against the paper yet: run extract on this session first")
    slug = plan["wiki_slug"]
    wiki_dir, staging = os.path.join(ROOT, "wiki"), os.path.join(sdir, "staging")
    os.makedirs(staging, exist_ok=True)
    for fn in os.listdir(staging):                              # an earlier draft's pages may be older than the wiki's now
        if fn.endswith(".md"):
            os.remove(os.path.join(staging, fn))
    if os.path.isfile(os.path.join(sdir, ledger_mod.STAGED)):   # finalize refuses until this draft has written its own
        os.remove(os.path.join(sdir, ledger_mod.STAGED))
    areas = _theme_areas([*(claims.get("areas") or []), *(plan.get("areas") or [])])
    plan["areas_resolved"] = areas
    title = review.page_title(rconf, claims)
    titles = {**wiki_titles(), slug: title}
    edge_kinds = review.edge_kinds()

    led, before = ledger_mod.load(ROOT), ledger_mod.load(ROOT)
    plan["ledger_from"] = ledger_mod.digest(ROOT)               # finalize refuses when another digest changed it since
    have = review.concept_pages(wiki_dir)
    renamed, moved = ledger_mod.aliases(ROOT), []
    for old, new in renamed.items():                            # a page renamed or merged by hand since
        if old in led.concepts and old != new and new in have:
            led.merge(old, new)
            before.also_as(old, new)
        elif old not in titles and new in titles and led.by_review(old):
            led.rename_review(old, new)
            before.rename_review(old, new)
            moved.append(new)
    touched = led.drop_review(slug) + [c for r in moved for c in led.by_review(r)]
    for cslug, row in claims["new_concepts"].items():
        led.add_concept(cslug, row)
    for m in claims["mentions"]:
        cslug = m["concept"]
        if cslug not in led.concepts and cslug not in have:
            cslug = renamed.get(cslug, cslug)
        if cslug not in led.concepts:                           # a page the ledger did not know, or a name gone since extract
            led.add_concept(cslug, have.get(cslug) or claims["known_concepts"][m["concept"]])
        led.add_mention(cslug, slug, {**{k: v for k, v in m.items() if k != "concept"},
                                      "source": review.source_id(claims), "number": claims.get("review")})
        touched.append(cslug)
    touched = list(dict.fromkeys(touched))
    needed = ledger_mod.min_reviews()
    created = [c for c in touched if c not in titles and c in led.concepts and led.qualifies(c, needed, titles)]
    titles.update({c: concept_pages.concept_name(c, led.concepts[c]) for c in created})
    led.prune(keep=have)

    def read(page):
        path = os.path.join(wiki_dir, f"{page}.md")
        if not os.path.isfile(path):
            return None
        with open(path, encoding="utf-8") as f:
            return f.read()

    def stage(page, text):
        with open(os.path.join(staging, f"{page}.md"), "w", encoding="utf-8") as f:
            f.write(text)

    body = review.render_paper(rconf, claims, plan, titles)
    existing = read(slug)
    if existing is not None:
        body = merge_frontmatter(existing, body)
        raws = plan.get("raws") or [claims["raw"]]
        raw_line = "raw: " + (raws[0] if len(raws) == 1 else "[" + ", ".join(raws) + "]")
        body = re.sub(r"^raw:.*$", lambda _m: raw_line, body, count=1, flags=re.M)     # a catalog stub named only the paper
        old_areas = (frontmatter.parse(existing)[0] or {}).get("area")
        old_areas = [old_areas] if isinstance(old_areas, str) else list(old_areas or [])
        if len(_theme_areas(old_areas)) < len(old_areas):       # the kb's areas changed: the old ones no longer exist
            body = re.sub(r"^area:.*$", f"area: [{', '.join(areas)}]", body, count=1, flags=re.M)
        if re.search(r"^## \d\d ", existing, re.M):             # the older layout wrote kinds this one does not
            body = concept_pages.set_relations(body, review.OLD_KINDS, [])
    body = concept_pages.refresh_review(body, led, slug, titles, edge_kinds, before)
    stage(slug, body)
    with open(os.path.join(sdir, "draft.md"), "w", encoding="utf-8") as f:
        f.write(body)

    themed = [a for a in areas if f"{TOPIC_PREFIX}{a}" in titles]
    related = {led.concepts[c].get("variant_of") for c in created}
    related |= {c for c, row in led.concepts.items() if row.get("variant_of") in created}
    for c in sorted(b for b in related if b in have):
        led.add_concept(c, have[c])
        touched.append(c)
    for c in dict.fromkeys(touched):
        if c not in created and c not in have:
            continue
        if c not in led.concepts:                               # its last mention is gone, its page stays
            led.add_concept(c, have[c])
        own = [a for a in _theme_areas([led.concepts[c].get("area") or ""]) if f"{TOPIC_PREFIX}{a}" in titles]
        area = (own or themed or [None])[0]
        old = read(c)
        text = concept_pages.concept_page(c, led, titles, edge_kinds, area=area, existing=old, before=before)
        if text != old:
            stage(c, text)
        if c in created and area:
            review.stage_lines(staging, wiki_dir, f"{TOPIC_PREFIX}{area}", "Key concepts", [f"- {links.link(c, titles[c])}"])
    earlier = dict.fromkeys([*moved, *(m["review"] for c in created for m in led.of(c))])
    earlier.pop(slug, None)
    for r in earlier:
        old = read(r)
        text = old and concept_pages.refresh_review(old, led, r, titles, edge_kinds, before)
        if text and text != old:
            stage(r, text)
    with open(os.path.join(sdir, ledger_mod.STAGED), "w", encoding="utf-8") as f:
        f.write(led.dump())
    with open(os.path.join(sdir, "plan.json"), "w", encoding="utf-8") as f:
        json.dump(plan, f, indent=2)
        f.write("\n")
    waiting = sum(c not in have and c not in created for c in {m["concept"] for m in claims["mentions"]})
    print(f"draft → staging/{slug}.md; {len(created)} new concept page(s), {waiting} concept(s) waiting for more reviews")
    return os.path.join(staging, f"{slug}.md")
