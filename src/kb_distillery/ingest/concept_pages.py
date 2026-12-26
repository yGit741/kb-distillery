"""Pages of a review kb, rendered from the concept ledger (kb_distillery.vault.concepts).

A concept page is an opening paragraph, one block that fits its type, and the references: the reviews that say
something about the concept ("Main references": one line, an exact quote and its page) and those that only name it
("Also mentioned in"). The sections named by `MANAGED` are written again from the ledger every time; every other
line of an existing page, `## My notes` included, stays as it is.
"""
import hashlib
import re

from kb_distillery.graph import relations
from kb_distillery.vault import frontmatter, links
from kb_distillery.vault import concepts as ledger_mod
from kb_distillery.vault.schema import TYPE_LABEL, TYPE_STATUS

MAIN = "Main references"
MAIN_QUESTION = "Main references: how each review answers it"
ALSO = "Also mentioned in"
RELATED = "Related concepts"
VARIANTS = "Variants"                                     # what the section was called when it held variants only
CONNECTED = "Connected pages"
SO_FAR = "From the reviews digested so far; others may mention it too."
MANAGED = (MAIN, MAIN_QUESTION, ALSO, RELATED, VARIANTS)
LINKS = "External links"
GENERAL = "general knowledge"                             # the mark of a relation that no paper was quoted for
AFTER = ("External links", "My notes")                     # a managed section new to a page goes before these


def section_span(text, heading):
    """(start, end) of `## heading` with its lines, up to the next `## `; None when the page has no such section."""
    m = re.search(rf"^## {re.escape(heading)}[ \t]*$", text, re.M)
    if not m:
        return None
    nxt = re.search(r"^## ", text[m.end():], re.M)
    return m.start(), m.end() + nxt.start() if nxt else len(text)


def put_section(text, heading, body, before=AFTER):
    """`text` with `## heading` holding `body`: replaced in place, added before the first of `before` (else at the
    end) when missing, taken out when `body` is empty."""
    span = section_span(text, heading)
    if not body.strip():
        return text if span is None else (text[:span[0]] + text[span[1]:]).rstrip("\n") + "\n"
    block = f"## {heading}\n\n{body.strip()}\n"
    if span is None:
        spots = [s[0] for s in (section_span(text, h) for h in before) if s]
        at = min(spots) if spots else len(text)
        span = (at, at)
    head, tail = text[:span[0]].rstrip("\n"), text[span[1]:].lstrip("\n")
    return f"{head}\n\n{block}" + (f"\n{tail}" if tail else "")


def set_relations(text, kinds, rels):
    """The page with its `relations:` of these `kinds` replaced by `rels`; relations of other kinds stay."""
    have = relations.parse_relations(text)
    want = [r for r in have if r["kind"] not in kinds] + list(rels)
    if want == have:
        return text
    if want:
        return relations.set_relations(text, want)
    return text.replace(relations.relations_block(text).rstrip("\n") + "\n", "", 1)


def swap_relations(text, mine, rels):
    """The page with the relations the ledger gave it before (`mine`: {(to, kind)}) replaced by `rels`. One written by
    hand, or given a note other than the ledger's own mark, stays."""
    have = relations.parse_relations(text)
    kept = [r for r in have if r.get("note") not in ("", None, GENERAL) or (r["to"], r["kind"]) not in mine]
    pairs = {(r["to"], r["kind"]) for r in kept}
    want = kept + [r for r in rels if (r["to"], r["kind"]) not in pairs]
    if want == have:
        return text
    return relations.set_relations(text, want) if want else set_relations(text, {r["kind"] for r in have}, [])


# What a relation between two concepts is called on the page of the one that states it, and on the other's.
RELATION_LABELS = {"variant-of": ("A variant of", "Has the variant"), "uses": ("Uses", "Used by"),
                   "addresses": ("Helps answer", "Answered in part by")}
_RELATED_LINE = re.compile(r"^- (?:(?:A variant of )?|\*\*(?P<label>" + "|".join(x for pair in RELATION_LABELS.values() for x in pair)
                           + r")\*\* )\[(?:[^\[\]\\]|\\.)*\]\((?P<slug>[^()\s/]+)\.md\)(?P<more> · .*)?$")


def _by_hand(text, heading, mine):
    """What a section holds that the ledger did not write: all but its own kind of line about one of the slugs in `mine`."""
    def ours(line):
        m = _RELATED_LINE.match(line)
        return m and m["slug"] in mine and (m["label"] or not m["more"])
    span = section_span(text, heading)
    body = text[span[0]:span[1]].split("\n")[1:] if span else []
    return "\n".join(line for line in body if not ours(line)).strip("\n")


def related(led, slug, titles):
    """The lines of "Related concepts": what this concept states, with the quote behind it, then what others state about
    it. The review of a quote is named, not linked: it need not deal with this concept, and a link is a line in the graph."""
    order, numbers = list(RELATION_LABELS), led.numbers()
    rows = [(0, r["to"], r) for r in led.links(slug)] + [(1, s, r) for s, r in led.linked_from(slug)]
    out = []
    for side, other, r in sorted((x for x in rows if x[1] in titles and x[2]["kind"] in order), key=lambda x: (x[0], order.index(x[2]["kind"]), x[1])):
        line = f"- **{RELATION_LABELS[r['kind']][side]}** {links.page_link(other, titles)}"
        if r.get("general"):
            line += f" · {str(r.get('why') or '').rstrip(' .')} ({GENERAL})."
        elif r.get("why"):
            line += f" · {r['why']}"
        if not side and r.get("quote"):
            where = f"review #{numbers[r['review']]}" if r["review"] in numbers else links.plain(titles.get(r["review"], "a review"))
            line += f" “{r['quote']}” ({where}, p. {r['page']})"
        out.append(line)
    return out


def _line(m, titles, main):
    where = links.page_link(m["review"], titles)
    if not main:
        return f"- {where}: {m['says']}"
    return f"- {where} · **{ledger_mod.KIND_LABELS.get(m['kind'], m['kind'])}** · {m['says']} “{m['quote']}” (p. {m['page']})"


def references(led, slug, titles):
    """(main lines, passing lines) of a concept, for the reviews that have a page."""
    rows = [m for m in led.of(slug) if m["review"] in titles]
    return ([_line(m, titles, True) for m in rows if m.get("role") == "main"],
            [_line(m, titles, False) for m in rows if m.get("role") != "main"])


def question_name(text):
    from kb_distillery.ingest.draft import question_name as clip
    return clip(text)


def concept_name(slug, concept):
    name = concept.get("name") or slug.replace("-", " ").capitalize()
    return question_name(name) if concept.get("type") == "question" else name


def _formula(concept, titles=()):
    f = concept.get("formula") or {}
    if not f.get("latex"):
        return ""
    symbols = "\n".join(f"- ${k.strip().strip('$')}$: {v}" for k, v in (f.get("symbols") or {}).items())
    return (f"$$\n{f['latex']}\n$$" + (f"\n\n{symbols}" if symbols else "")
            + (f"\n\nFrom {links.page_link(f['review'], titles)}." if f.get("review") in titles else ""))


def _own_block(concept, titles=()):
    """[(heading, body)] of what a new page of this type says besides its opening and its references."""
    t = concept.get("type")
    if t == "question":
        full = concept.get("name") or ""                    # the title says it already, unless it had to be cut
        return [("Question", full if question_name(full) != full else "")]
    if t == "resource":
        return [("An example", concept.get("example") or ""), ("How it is scored", concept.get("scoring") or ""),
                ("What papers use it for", concept.get("used_for") or "")]
    if t != "math-tool" and concept.get("figure"):          # one visual: the figure stands in for the formula
        return []
    return [("Formula" if t == "math-tool" else "Key formula", _formula(concept, titles))]


def _figure(concept, titles):
    from kb_distillery.ingest.review import short_caption
    f = concept.get("figure") or {}
    if not f.get("ref") or f.get("review") not in titles:
        return ""
    label = re.sub(r"[\[\]]", " ", f.get("label") or "Figure").strip()
    caption = short_caption(f.get("caption") or "")
    return f"![{label}]({f['ref']})\n\n{caption + ' ' if caption else ''}From {links.page_link(f['review'], titles)}, p. {f['page']}."


def own_text(concept, titles):
    """What a concept page says itself, before its references: the opening, its other names and the block of its type."""
    out = [concept.get("opening") or concept.get("definition") or ""]
    if concept.get("also"):
        out.append(f"Also called: {', '.join(concept['also'])}.")
    if concept.get("figure"):
        out.append(_figure(concept, titles))
    out += [f"## {heading}\n\n{body.strip()}" for heading, body in _own_block(concept, titles) if body.strip()]
    return "\n\n".join(x for x in out if x)


def own_span(text):
    """(start, end) of that part in a page: from its title to the first managed section, "External links" or notes."""
    m = re.search(r"^# .*$", text, re.M)
    start = m.end() if m else len(text)
    ends = [s[0] for s in (section_span(text, h) for h in (*MANAGED, *AFTER)) if s and s[0] >= start]
    return start, min(ends) if ends else len(text)


def own_hash(text):
    start, end = own_span(text)
    return hashlib.sha1(" ".join(text[start:end].split()).encode()).hexdigest()[:16]


def put_own_text(text, body):
    start, end = own_span(text)
    tail = text[end:]
    return f"{text[:start]}\n\n{body.strip()}\n" + (f"\n{tail}" if tail else "")


def _link_lines(concept):
    return [f"- [{x['label']}]({x['url']})" + (f": {x['note']}" if x.get("note") else "") for x in concept.get("links") or []]


def put_links(text, concept, was=()):
    """The page's "External links" written from the concept's `links`; a line the engine did not write as it stands was
    added or changed by hand and stays. `was`: the links the page was written from."""
    ours = {*_link_lines(concept), *_link_lines({"links": was})}
    span = section_span(text, LINKS)
    body = text[span[0]:span[1]].split("\n")[1:] if span else []
    hand = "\n".join(line for line in body if line not in ours).strip("\n")
    new = [line for line, x in zip(_link_lines(concept), concept.get("links") or []) if f"]({x['url']})" not in hand]
    return put_section(text, LINKS, "\n".join(x for x in ("\n".join(new), hand) if x), before=("My notes",))


def concept_page(slug, led, titles, edge_kinds=(), area=None, existing=None, before=None):
    """A concept's page: a new one from the ledger, or the existing page with its managed sections written again.
    `before`: the ledger the existing page was written from; relations it does not hold were added by
    hand and stay."""
    concept = led.concepts.get(slug) or {}
    ctype = concept.get("type") or "idea"
    if existing is None:
        status = [s for s in ("seed", "open") if s in TYPE_STATUS.get(ctype, ())]
        name = concept_name(slug, concept)
        title = frontmatter.title_line(name)
        text = "\n".join(["---", f"type: {ctype}", "layer: concept", *([title] if title else []),
                          f"area: [{area or ''}]", *(f"maturity: {s}" for s in status[:1]), "---", "", f"# {name}", ""])
        text = put_own_text(text, own_text(concept, titles))
    else:
        text = existing
    main, also = references(led, slug, titles)
    if main:
        main = [SO_FAR + "\n", *main]
    text = put_section(text, MAIN_QUESTION if ctype == "question" else MAIN, "\n".join(main),
                       before=(ALSO, RELATED, VARIANTS, *AFTER))
    text = put_section(text, ALSO, "\n".join(also), before=(RELATED, VARIANTS, *AFTER))
    before = before or ledger_mod.Ledger()
    mine = led.neighbours(slug) | before.neighbours(slug)
    hand = _by_hand(text, RELATED, mine)
    gap = "\n" if hand.startswith("- ") else "\n\n"
    text = put_section(text, RELATED, gap.join(x for x in ("\n".join(related(led, slug, titles)), hand) if x), before=(VARIANTS, *AFTER))
    text = put_section(text, VARIANTS, _by_hand(text, VARIANTS, mine))
    # No note on them but the mark: a relation that has another one counts as written by hand and would stay for good.
    return swap_relations(text, {(r["to"], r["kind"]) for r in before.links(slug) if r["kind"] in edge_kinds},
                          [{"to": r["to"], "kind": r["kind"], "note": GENERAL if r.get("general") else ""} for r in led.links(slug)
                           if r["to"] in titles and r["kind"] in edge_kinds])


def updated(led, before, touched, created, have, titles, edge_kinds, read, area_of, reviews=(), skip=None):
    """[(slug, new text)] of every page that changes when the mentions of the concepts in `touched` did: their pages
    (new ones for `created`), the pages of the concepts related to a new one, the reviews in `reviews` and those that name a
    created concept. `have`: the concepts with a page; `read(slug)`: a page's text or None; `skip`: a review the
    caller writes itself."""
    out = {}
    near = {n for c in created for n in led.neighbours(c)}
    for c in dict.fromkeys([*touched, *sorted(n for n in near if n in have)]):
        if c not in created and c not in have:
            continue
        if c not in led.concepts:                               # a page the ledger did not know, or lost its last mention
            led.add_concept(c, have[c])
        old = read(c)
        new = concept_page(c, led, titles, edge_kinds, area=area_of(c), existing=old, before=before)
        if old is None:
            led.concepts[c]["written"] = {"text": own_hash(new)}
        out[c] = (old, new)
    for r in dict.fromkeys([*reviews, *(m["review"] for c in created for m in led.of(c))]):
        old = read(r) if r != skip else None
        if old:
            out[r] = (old, refresh_review(old, led, r, titles, edge_kinds, before))
    return [(slug, new) for slug, (old, new) in out.items() if new != old]


def connected(led, review, titles):
    """The body of a review's "Connected pages": its concepts that have a page, then the names of those that wait."""
    rows, waiting = [], []
    mine = led.by_review(review)
    order = {k: i for i, k in enumerate(ledger_mod.KINDS)}
    for slug, m in sorted(mine.items(), key=lambda kv: (kv[1].get("role") != "main", order.get(kv[1].get("kind"), 9), kv[0])):
        concept = led.concepts.get(slug) or {}
        if slug in titles:
            verb = ledger_mod.KIND_LABELS.get(m.get("kind"), "") if m.get("role") == "main" else "Mentioned"
            label = TYPE_LABEL.get(concept.get("type"), "")
            rows.append(f"- {links.page_link(slug, titles)}" + (f" ({label})" if label else "") + f" · **{verb}** · {m['says']}")
        else:
            waiting.append(concept_name(slug, concept))
    out = "\n".join(rows)
    if waiting:
        out += ("\n\n" if out else "") + "Named here, without a page yet: " + "; ".join(waiting) + "."
    return out


def review_relations(led, review, titles, edge_kinds):
    """The review page's `relations:`: its main mentions of concepts that have a page, of kinds the kb declares."""
    return [{"to": slug, "kind": m["kind"], "note": ""} for slug, m in sorted(led.by_review(review).items())
            if m.get("role") == "main" and slug in titles and m.get("kind") in edge_kinds]


def refresh_review(text, led, review, titles, edge_kinds, before=None):
    """A review page with its connected pages and relations written again from the ledger; `before` as in concept_page."""
    text = put_section(text, CONNECTED, connected(led, review, titles))
    old = (before or ledger_mod.Ledger()).by_review(review)
    return swap_relations(text, {(c, m.get("kind")) for c, m in old.items()}, review_relations(led, review, titles, edge_kinds))
