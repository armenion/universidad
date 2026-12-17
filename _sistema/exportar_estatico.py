#!/usr/bin/env python3
"""Genera la versión estática en docs/ para GitHub Pages o Cloudflare Pages."""

import json
import re
import shutil
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
SISTEMA_DIR = BASE_DIR / "_sistema"
STATIC_DIR = SISTEMA_DIR / "static"
DATA_FILE = SISTEMA_DIR / "data.json"
DOCS_DIR = BASE_DIR / "docs"

ALLOWED_EXT = {".md", ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
CAREER_FOLDERS = [
    ("01-Agricola-Horticultura-S5", "horticultura"),
    ("02-Educacion-Fisica-Matematica-S8", "matematica"),
]


def build_graph(data):
    courses_by_folder = {c["folder_path"]: c for c in data["courses"]}
    nodes = []
    node_by_rel = {}
    by_stem = {}

    for folder_name, career_id in CAREER_FOLDERS:
        root_dir = BASE_DIR / folder_name
        if not root_dir.exists():
            continue
        for md_file in sorted(root_dir.rglob("*.md")):
            rel = str(md_file.relative_to(BASE_DIR))
            parts = Path(rel).parts
            course_folder = "/".join(parts[:2]) if len(parts) >= 2 else ""
            course = courses_by_folder.get(course_folder)
            first_line = ""
            try:
                text = md_file.read_text(encoding="utf-8")
                for ln in text.splitlines():
                    if ln.strip().startswith("# "):
                        first_line = ln.strip()[2:].strip()
                        break
            except Exception:
                text = ""
            label = first_line or md_file.stem
            if len(label) > 38:
                label = label[:35] + "..."
            node = {
                "id": rel,
                "rel_path": rel,
                "stem": md_file.stem,
                "label": label,
                "career_id": career_id,
                "course_id": course["id"] if course else None,
                "course_name": course["short_name"] if course else folder_name,
                "content": text,
            }
            nodes.append(node)
            node_by_rel[rel] = node
            by_stem.setdefault(md_file.stem.lower(), []).append(rel)

    edges = []
    edge_seen = set()
    wikilink_re = re.compile(r"!?\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]")
    mdlink_re = re.compile(r"\[[^\]]+\]\(([^)]+\.md)\)")

    for node in nodes:
        src = node["id"]
        src_dir = (BASE_DIR / src).parent
        text = node.pop("content", "")
        for match in wikilink_re.findall(text):
            target_key = match.strip().lower()
            candidates = []
            if target_key.endswith(".md") and match.strip() in node_by_rel:
                candidates = [match.strip()]
            elif target_key in by_stem:
                candidates = by_stem[target_key]
            elif (target_key + ".md") in node_by_rel:
                candidates = [target_key + ".md"]
            for dst in candidates:
                if dst != src and (src, dst) not in edge_seen:
                    edge_seen.add((src, dst))
                    edges.append({"source": src, "target": dst})
        for match in mdlink_re.findall(text):
            resolved = (src_dir / match.strip()).resolve()
            if BASE_DIR in resolved.parents:
                dst = str(resolved.relative_to(BASE_DIR))
                if dst in node_by_rel and dst != src and (src, dst) not in edge_seen:
                    edge_seen.add((src, dst))
                    edges.append({"source": src, "target": dst})

    return {"nodes": nodes, "edges": edges}


def main():
    if DOCS_DIR.exists():
        shutil.rmtree(DOCS_DIR)
    (DOCS_DIR / "static").mkdir(parents=True, exist_ok=True)
    (DOCS_DIR / "static-api" / "course-files").mkdir(parents=True, exist_ok=True)
    (DOCS_DIR / "static-api" / "files").mkdir(parents=True, exist_ok=True)
    (DOCS_DIR / "vault").mkdir(parents=True, exist_ok=True)

    # Copiar assets estáticos y ajustar rutas relativas en index.html
    for fname in ("styles.css", "app.js"):
        shutil.copy2(STATIC_DIR / fname, DOCS_DIR / "static" / fname)
    index_html = (STATIC_DIR / "index.html").read_text(encoding="utf-8")
    index_html = index_html.replace('href="/static/', 'href="./static/').replace('src="/static/', 'src="./static/')
    (DOCS_DIR / "index.html").write_text(index_html, encoding="utf-8")
    (DOCS_DIR / ".nojekyll").write_text("", encoding="utf-8")

    # Cargar data.json y calcular files_count
    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    for c in data["courses"]:
        cdir = BASE_DIR / c["folder_path"]
        md_files = list(cdir.rglob("*.md")) if cdir.exists() else []
        c["files_count"] = len(md_files)

        course_files = []
        if cdir.exists():
            for f in sorted(cdir.rglob("*")):
                if f.is_file() and f.suffix.lower() in ALLOWED_EXT:
                    course_files.append({
                        "name": str(f.relative_to(cdir)),
                        "rel_path": str(f.relative_to(BASE_DIR)),
                        "ext": f.suffix.lower(),
                    })
        (DOCS_DIR / "static-api" / "course-files" / f"{c['id']}.json").write_text(
            json.dumps({"course": c, "files": course_files}, ensure_ascii=False),
            encoding="utf-8",
        )

    (DOCS_DIR / "static-api" / "data.json").write_text(
        json.dumps(data, ensure_ascii=False), encoding="utf-8"
    )
    (DOCS_DIR / "static-api" / "graph.json").write_text(
        json.dumps(build_graph(data), ensure_ascii=False), encoding="utf-8"
    )

    # Copiar apuntes y adjuntos de ambas carreras a docs/vault/ y JSONs de lectura para .md
    count_files = 0
    for folder_name, _ in CAREER_FOLDERS:
        root_dir = BASE_DIR / folder_name
        if not root_dir.exists():
            continue
        for f in sorted(root_dir.rglob("*")):
            if not f.is_file() or f.suffix.lower() not in ALLOWED_EXT:
                continue
            rel = f.relative_to(BASE_DIR)
            dest = DOCS_DIR / "vault" / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(f, dest)
            count_files += 1
            if f.suffix.lower() == ".md":
                md_json = DOCS_DIR / "static-api" / "files" / f"{rel}.json"
                md_json.parent.mkdir(parents=True, exist_ok=True)
                md_json.write_text(
                    json.dumps({
                        "type": "markdown",
                        "name": f.name,
                        "rel_path": str(rel),
                        "content": f.read_text(encoding="utf-8"),
                    }, ensure_ascii=False),
                    encoding="utf-8",
                )

    print(f"Sitio estático generado en {DOCS_DIR} ({count_files} archivos de materias).")


if __name__ == "__main__":
    main()
