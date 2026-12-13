"""A wiki that groups its pages with `tags:` and never with `area:` (an imported OKF bundle) gets its tags as themes,
so the graph opens divided; a wiki that declares areas, or has too many free-form tags, is untouched. A throwaway
knowledge base viewed read-only, never a real vault."""
from kb_distillery.graph.snapshot import MAX_TAG_THEMES, build_graph_snapshot
from kb_distillery.services.kbview import KbView
from kb_distillery.vault import schema


def _view(tmp_path, pages):
    root = tmp_path / "tags"
    (root / "wiki").mkdir(parents=True)
    (root / "kb.toml").write_text(f'[kb]\nid = "tags"\nname = "Tags"\nschema_version = "{".".join(map(str, schema.SCHEMA_VERSION))}"\n')
    for slug, fm in pages.items():
        (root / "wiki" / f"{slug}.md").write_text(f"---\ntype: idea\n{fm}---\n# {slug}\n")
    return KbView(id="tags", name="Tags", root=str(root), types=schema._T, active=False)


def _areas(snap):
    return {n["slug"]: n["areas"] for n in snap["nodes"]}


def test_tags_become_themes_when_no_page_declares_an_area(tmp_path):
    snap = build_graph_snapshot(view=_view(tmp_path, {"a": "tags: [radar]\n", "b": "tags: [radar, lidar]\n", "c": ""}))
    assert _areas(snap) == {"a": ["radar"], "b": ["radar", "lidar"], "c": []}


def test_a_wiki_with_areas_keeps_them(tmp_path):
    snap = build_graph_snapshot(view=_view(tmp_path, {"a": "area: Sensing\ntags: [radar]\n", "b": "tags: [lidar]\n"}))
    assert _areas(snap) == {"a": ["Sensing"], "b": []}


def test_too_many_free_form_tags_are_not_themes(tmp_path):
    pages = {f"p{i}": f"tags: [t{i}]\n" for i in range(MAX_TAG_THEMES + 1)}
    snap = build_graph_snapshot(view=_view(tmp_path, pages))
    assert all(a == [] for a in _areas(snap).values())
