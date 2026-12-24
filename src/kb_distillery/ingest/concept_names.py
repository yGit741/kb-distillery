"""How a review kb finds a concept's name in a paper: its spellings, model families, and the text without references."""
import re

MODEL = "model"                                          # `resource` of a concept that is a model family


def names_of(slug, concept):
    return [n for n in (concept.get("name") or slug.replace("-", " "), *(concept.get("also") or [])) if n]


def family(name):
    """The family a released model belongs to: its name without version, size and what follows (`Qwen2.5-7B-Instruct`
    -> `Qwen`, `DeepSeek-R1` -> `DeepSeek`). A name that is hardly more than its version (`T5`, `o1`) stays."""
    name = " ".join(str(name or "").split())
    m = re.match(r"(.*?)(?:[\s-]+[A-Za-z]{0,2})?\d[\d._]*(?:x\d+)?[A-Za-z]?(?=[\s/:(-]|$)", name)      # not the 2 of Word2Vec
    base = m.group(1).rstrip(" -/(") if m else name
    return base if len(re.sub(r"[^A-Za-z]", "", base)) >= 3 else name


def _spelled(name):
    """A pattern for one name: `MATH-500` is also MATH500, `Olympiad Bench` also OlympiadBench."""
    tokens = [t for t in re.split(r"[\s-]+", name) if t]
    out = ""
    for i, t in enumerate(tokens):
        if i:
            loose = t[0].isdigit() or min(len(t), len(tokens[i - 1])) >= 4
            out += r"[\s-]*" if loose else r"[\s-]+"
        parts = re.split(r"(?<=[A-Za-z])(?=\d)|(?<=[a-z]{3})(?=[A-Z][a-z]{2})", t)
        out += r"[\s-]*".join(map(re.escape, parts))
    return out


def name_pattern(names, versions=False):
    """Matches one of these names as whole words. A short name in capitals (ES, GQA) is matched as written, since in
    small letters it is another word; None when no name is long enough to look for. `versions`: a model family, also
    found in the names of its versions (`Qwen2.5-7B`)."""
    parts = []
    for n in dict.fromkeys(names):
        bare = re.sub(r"\s*\([^)]*\)\s*$", "", n).strip()            # "Blockwise local distillation (BLD)"
        inner = re.search(r"\(([^)]+)\)\s*$", n)
        for x in dict.fromkeys([bare, *([inner.group(1).strip()] if inner else [])]):
            if len(x) < 2:
                continue
            exact = len(x) <= 5 and x.upper() == x
            parts.append(_spelled(x) if exact else f"(?i:{_spelled(x)})")
    if not parts:
        return None
    version = r"(?:[\s-]?[A-Za-z]?\d[\w.]*(?:-[\w.]+)*)?" if versions else ""
    return re.compile(rf"(?<!\w)(?:{'|'.join(parts)})(?:e?s)?{version}(?!\w)")


def pattern_of(slug, concept):
    return name_pattern(names_of(slug, concept), versions=concept.get("resource") == MODEL)


REFERENCES = re.compile(r"^[ \t#*]*(?:\d+[. ]+)?(?:references|bibliography)[ \t*:]*$", re.I | re.M)
# What ends the references: a marked heading (a parsed page marks them all), or in plain text a line of its own after a
# blank one. A wrapped line of a reference ("E. Brown, Benjamin Mann", "A Survey of ...") is neither.
_SUPPLEMENT = r"(?:Appendix|APPENDIX|Appendices|Supplement(?:ary|al)|SUPPLEMENTARY)\b.*"
APPENDIX = re.compile(rf"^[ \t]*\#+[ \t*]*(?:{_SUPPLEMENT}|[A-H](?:\.\d+)*\.?[ \t]+\S.*)$"
                      rf"|(?:(?<=\n\n)|\A)[ \t*]*(?:{_SUPPLEMENT}|[A-H]\.?[ \t]+[A-Z][^.,\n]{{2,70}})$", re.M)


def without_references(pages):
    """The pages with the reference list blanked: a work that is only cited there is not dealt with."""
    out, inside = [], False
    for p in pages:
        kept, at = [], 0
        while at < len(p):
            m = (APPENDIX if inside else REFERENCES).search(p, at)
            if not inside:
                kept.append(p[at:m.start() if m else len(p)])
            if m is None:
                break
            inside, at = not inside, m.start() if inside else m.end()
        out.append("".join(kept))
    return out
