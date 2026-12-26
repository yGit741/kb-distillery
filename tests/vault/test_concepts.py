"""The concept ledger: when a concept gets a page, and what a review digested again leaves behind."""
import pytest

from kb_distillery.vault import acronyms, concepts


def _led(ctype, rows):
    led = concepts.Ledger({"x": {"type": ctype, "name": "X"}})
    for i, m in enumerate(rows):
        led.add_mention("x", f"paper-{i}", {"role": "main", "kind": "uses", "says": "s", "source": f"arxiv:{i}", **m})
    return led


@pytest.mark.parametrize("ctype,rows,ok", [
    ("resource", [{}], False),
    ("resource", [{}, {"role": "passing"}], True),
    ("resource", [{}, {"source": "arxiv:0"}], False),                    # two reviews of one paper
    ("idea", [{}, {}], False),                                           # nobody is mainly about it
    ("idea", [{"about": True}, {"role": "passing"}], True),
    ("question", [{}, {"about": True}], True),
    ("math-tool", [{}, {"role": "passing"}], False),                     # only one really uses it
    ("math-tool", [{}, {}], True),
])
def test_the_bar_for_a_page(ctype, rows, ok):
    assert _led(ctype, rows).qualifies("x") is ok


def test_the_bar_is_a_setting():
    class Cfg:
        def section(self, _n):
            return {"review": {"min_reviews": self.n}}
    cfg = Cfg()
    cfg.n = 3
    assert concepts.min_reviews(cfg) == 3
    cfg.n = "two"
    with pytest.raises(ValueError, match="min_reviews"):
        concepts.min_reviews(cfg)


def test_dump_reads_back_and_a_review_again_replaces_its_rows():
    led = _led("idea", [{"about": True}, {}])
    again = concepts.parse(led.dump())
    assert again.dump() == led.dump()
    assert again.drop_review("paper-1") == ["x"]
    again.add_mention("x", "paper-1", {"role": "passing", "says": "new"})
    assert len(again.of("x")) == 2 and again.of("x")[1]["says"] == "new"
    with pytest.raises(concepts.LedgerError, match="line 1"):
        concepts.parse("not json\n")


def test_merge_moves_names_and_mentions():
    led = concepts.Ledger({"cot": {"type": "idea", "name": "CoT"}, "chain": {"type": "idea", "name": "Chain of thought"},
                           "v": {"type": "idea", "name": "V", "variant_of": "cot"}})
    led.add_mention("cot", "a", {"role": "main", "says": "m"})
    led.add_mention("cot", "b", {"role": "passing", "says": "p"})
    led.add_mention("chain", "a", {"role": "passing", "says": "q"})
    led.merge("cot", "chain")
    assert set(led.concepts) == {"chain", "v"} and led.concepts["chain"]["also"] == ["CoT"]
    assert [(m["review"], m["says"]) for m in led.of("chain")] == [("a", "m"), ("b", "p")]
    assert led.concepts["v"]["variant_of"] == "chain" and led.find("cot") == "chain"


@pytest.mark.parametrize("title,text,missing", [
    ("CLIP", "CLIP (Contrastive Language-Image Pre-training) is a model.", []),
    ("CLIP", "CLIP is a model. It means Contrastive Language-Image Pre-training.", ["CLIP"]),
    ("ARC-AGI", "ARC-AGI (Abstraction and Reasoning Corpus for Artificial General Intelligence) is a set.", []),
    ("LoRA", "LoRA (Low-Rank Adaptation) trains few weights.", []),
    ("SimCLR", "SimCLR is the name of a contrastive method.", []),
    ("Do LLMs reason?", "Do large language models reason?", []),
    ("Attention", "It weighs inputs.", []),
    ("MS-COCO", "Microsoft Common Objects in Context (MS-COCO) is an image dataset.", []),
    ("SimCLR", "SimCLR (a Simple Framework for Contrastive Learning of Visual Representations) is a method.", []),
    ("XCiT", "XCiT (Cross-Covariance Image Transformer) is a vision transformer.", []),
    ("XNN", "XNN (an expensive neural network) is a model.", ["XNN"]),
    ("XCiT", "XCiT (an image model from a large lab) is a vision transformer.", ["XCiT"]),
    ("SimCLR", "SimCLR (a method from a large lab) learns from images.", ["SimCLR"]),
    ("BIRD", "BIRD (BIg Bench for LaRge-scale Database Grounded Text-to-SQL Evaluation) is a benchmark.", []),
    ("SONAR", "SONAR (Sentence-level multimOdal and laNguage-Agnostic Representations) is a model.", []),
    ("BIRD", "BIRD (a BenchMark from a large lab) is a benchmark.", ["BIRD"]),
    ("LLM", "LLM (LLMs are big) is a model.", ["LLM"]),
    ("YaRN", "YaRN (Yet another RoPE extensioN method) extends a context window.", []),
    ("YaRN", "YaRN (a RoPE method) extends a context window.", ["YaRN"]),
    ("MOSES", "MOSES (Molecular Sets) is a benchmark.", []),
    ("MOSES", "MOSES (Molecular Data) is a benchmark.", ["MOSES"]),
    ("HiPPO-LegS (scaled memory)", "HiPPO-LegS (scaled memory) (High-order Polynomial Projection Operators) is a memory.", []),
    ("HiPPO-LegS (scaled memory)", "HiPPO-LegS (scaled memory) is a memory.", ["HiPPO"]),
    ("MOSES", "MOSES (model sets) is a benchmark.", ["MOSES"]),
    ("MOSES", "We study model scores (MOSES) here.", ["MOSES"]),
    ("DiT", "DiT (diffusion model in PyTorch) is a method.", ["DiT"]),
    ("SAM", "SAM (segmentation approach by DeepMind) is a method.", ["SAM"]),
    ("SLiC (Sequence Likelihood Calibration)", "SLiC (Sequence Likelihood Calibration) is a method.", []),
    ("SLiC (Sequence Likelihood Calibration)", "SLiC (Sequence Likelihood Calibration) (a training method) is used.", []),
])
def test_acronyms_a_first_sentence_leaves_unexplained(title, text, missing):
    assert acronyms.unexplained(title, text) == missing


def test_a_later_paper_did_not_introduce_what_an_earlier_one_deals_with():
    led = concepts.Ledger({"x": {"type": "idea", "name": "X"}})
    led.add_mention("x", "new", {"role": "main", "kind": "introduces", "source": "arxiv:2010.00747"})
    assert led.settle_introduced() == []
    led.add_mention("x", "old", {"role": "passing", "source": "arxiv:2005.10242"})
    assert led.settle_introduced() == []                              # a revised paper may name later work
    led.add_mention("x", "old", {"role": "main", "kind": "uses", "source": "arxiv:2005.10242"})
    assert led.settle_introduced(["x"]) == ["new"] and led.mentions[("x", "new")]["kind"] == "uses"


def test_merge_keeps_the_proven_relation_over_general_knowledge():
    general, proven = {"kind": "uses", "why": "W.", "general": True}, {"kind": "uses", "why": "W.", "quote": "Q", "review": "r"}
    for there, back in (([{"to": "c", **proven}], []), ([], [{"to": "old", **proven}])):
        led = concepts.Ledger({"old": {"type": "idea", "name": "Old", "relations": there}, "c": {"type": "idea", "name": "C", "relations": back},
                               "new": {"type": "idea", "name": "New", "relations": [{"to": "c", **general}, {"to": "d", **general}]},
                               "d": {"type": "idea", "name": "D"}})
        led.merge("old", "new")
        both = led.links("new") + led.links("c")
        assert [r["to"] for r in both if r.get("general")] == ["d"] and len([r for r in both if r.get("quote")]) == 1
