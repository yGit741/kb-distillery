"""Names in a paper's text: spellings, model families, the complete list of resources, and the word limits."""
import json
from types import SimpleNamespace

import pytest

from kb_distillery import llm
from kb_distillery.ingest import review
from kb_distillery.ingest.concept_names import MODEL, family, name_pattern, without_references

TYPES = ["idea", "question", "resource", "math-tool"]
PAGES = ["We train Qwen2.5-7B-Instruct and Qwen3-1.7B on it and report the MATH500 score of every model we have.",
         "We compare with CLIP here.\n\n## References\n\nCobbe et al. GSM8K: grade school math."]


@pytest.mark.parametrize("name, short", [
    ("Qwen2.5-7B-Instruct", "Qwen"), ("Llama-3.1-70B", "Llama"), ("DeepSeek-R1", "DeepSeek"), ("OLMo3", "OLMo"), ("GPT-4o", "GPT"),
    ("Qwen", "Qwen"), ("CLIP", "CLIP"), ("T5", "T5"), ("o1", "o1"),
    ("Word2Vec", "Word2Vec"), ("data2vec", "data2vec"), ("wav2vec 2.0", "wav2vec"),
    ("Mixtral-8x7B", "Mixtral"), ("Mixtral-8x22B-Instruct", "Mixtral"), ("InternVL2_5-8B", "InternVL")])
def test_a_model_belongs_to_its_family(name, short):
    assert family(name) == short


@pytest.mark.parametrize("name, text, versions, ok", [
    ("MATH-500", "on MATH500 we", False, True), ("MATH500", "on MATH-500 we", False, True),
    ("Olympiad Bench", "the OlympiadBench tasks", False, True), ("Qwen", "Qwen2.5-VL-3B-Instruct,", True, True),
    ("Qwen", "Qwen-2.5 models", True, True), ("Qwen", "Qwen2.5", False, False), ("GQA", "gqa", False, False), ("GSM8K", "GSM8Kx", False, False)])
def test_spellings_of_one_name(name, text, versions, ok):
    assert bool(name_pattern([name], versions).search(text)) is ok


def _res(name, what, **more):
    return {"name": name, "what": what, "definition": f"{name} is a thing.", "kind": "uses", "says": f"It uses {name}.", "quote": "", **more}


def _check(claims, have=None):
    return review.check({"title": "T", "mentions": [], "new_concepts": [], **claims}, PAGES, TYPES, have=have)


def test_resources_become_concepts_and_versions_of_a_model_one_family():
    quote = "We train Qwen2.5-7B-Instruct and Qwen3-1.7B on it"
    claims, dropped = _check({"resources": [_res("Qwen2.5-7B-Instruct", MODEL, quote=quote), _res("Qwen3-1.7B", MODEL),
                                            _res("MATH-500", "benchmark"), _res("GSM8K", "benchmark")]})
    assert [(m["concept"], m["role"]) for m in claims["mentions"]] == [("qwen", "main"), ("math-500", "passing")]
    row = claims["new_concepts"]["qwen"]
    assert row["name"] == "Qwen" and row["resource"] == MODEL and row["also"] == ["Qwen2.5-7B-Instruct", "Qwen3-1.7B"]
    assert any("gsm8k: named neither" in d for d in dropped)             # it stands in the reference list only
    assert "resources" not in claims


def test_a_paper_that_brings_two_ideas_still_introduces_its_own_benchmark():
    q = "report the MATH500 score of every model we have"
    ideas = [{"slug": s, "name": s, "type": "idea", "definition": "d"} for s in ("one", "two", "three")]
    ms = [{"concept": s, "role": "main", "kind": "introduces", "says": "s", "quote": q} for s in ("one", "two", "three")]
    claims, _ = _check({"mentions": ms, "new_concepts": ideas, "resources": [_res("MATH-500", "benchmark", kind="introduces", quote=q)]})
    assert [m["kind"] for m in claims["mentions"]] == ["introduces", "introduces", "uses", "introduces"]


def test_a_known_resource_is_joined_by_name_and_one_passed_over_is_reported():
    have = {"qwen": {"type": "resource", "name": "Qwen", "resource": MODEL}, "clip": {"type": "resource", "name": "CLIP"},
            "gsm8k": {"type": "resource", "name": "GSM8K"}}
    claims, dropped = _check({"resources": [_res("Qwen2.5-7B", MODEL)]}, have)
    assert [m["concept"] for m in claims["mentions"]] == ["qwen"] and not claims["new_concepts"]
    assert [d.split()[1] for d in dropped if "not in the answer" in d] == ["clip"]


def test_a_formula_the_paper_brings_is_no_math_tool():
    new = {"slug": "own-score", "name": "Own score", "type": "math-tool", "definition": "A score."}
    m = {"concept": "own-score", "role": "main", "kind": "introduces", "says": "s", "quote": "report the MATH500 score of every model we have"}
    claims, _ = _check({"mentions": [m], "new_concepts": [new]})
    assert claims["new_concepts"]["own-score"]["type"] == "idea"


def test_only_fields_over_their_limit_are_shortened_and_no_number_is_added(monkeypatch):
    asked = []
    answer = {"t0": "Short, in 7 steps.", "t1": "Now 99 percent."}
    monkeypatch.setattr(llm, "ask", lambda prompt, **_k: asked.append(prompt) or SimpleNamespace(text=json.dumps(answer), error="", usd=0.01))
    long = "word " * 150 + "in 7 steps."
    claims, dropped = {"summary": "Fine.", "method": long, "results": ["also " * 40]}, []
    answer.update(t1="Short, in 7 steps.", t2="Now 99 percent.")
    assert review.shorten(claims, dropped, "api", "m", "low", 100) == 0.01
    assert claims["method"] == "Short, in 7 steps." and claims["results"] == ["also " * 40] and claims["summary"] == "Fine."
    assert "Fine." not in asked[0] and len(dropped) == 1
    claims["results"] = []
    assert review.shorten(claims, dropped, "api", "m", "low", 100) == 0.0 and len(asked) == 1


@pytest.mark.parametrize("line", ["a benchmark for general assistants", "E. Brown, Benjamin Mann, Nick Ryder", "appendix of the first",
                                  "A Survey of Large Language Models", "G. Neubig"])
def test_a_wrapped_reference_line_does_not_end_the_references(line):
    page = f"Body.\n\n## References\n\nSome work:\n{line}\nCited work.\n\n## A Proofs\n\nAppendix text."
    kept = without_references([page])[0]
    assert "Cited work" not in kept and "Body." in kept and "Appendix text." in kept


@pytest.mark.parametrize("heading", ["# B Datasets, Models and Prompts", "## A.1 Human evaluation", "# Appendix", "Supplementary Material", "B Datasets"])
def test_an_appendix_after_the_references_is_kept(heading):
    kept = without_references([f"# References\n\nCited work.\n\n{heading}\n\nAppendix text."])[0]
    assert "Cited work" not in kept and "Appendix text." in kept
