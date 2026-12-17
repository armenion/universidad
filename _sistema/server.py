#!/usr/bin/env python3
"""Servidor web local para el Panel Universitario Dual."""

import datetime
import json
import mimetypes
import os
import re
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from auto_sync_github import schedule_sync

BASE_DIR = Path(__file__).resolve().parent.parent
SISTEMA_DIR = BASE_DIR / "_sistema"
STATIC_DIR = SISTEMA_DIR / "static"
DATA_FILE = SISTEMA_DIR / "data.json"
TEMPLATES_DIR = BASE_DIR / "_plantillas"

HOST = os.environ.get("UNI_HOST", "127.0.0.1")
PORT = int(os.environ.get("UNI_PORT", "8097"))

TEMPLATE_MAP = {
    "apunte": "apunte-clase.md",
    "guia": "guia-estudio-tema.md",
    "tarea": "resolucion-tarea.md",
    "formulas": "banco-formulas-conceptos.md",
    "practica": "practica-campo-lab.md",
}


def load_data():
    return json.loads(DATA_FILE.read_text(encoding="utf-8"))


def save_data(data):
    DATA_FILE.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    schedule_sync()


def slugify(text):
    text = text.lower().strip()
    text = re.sub(r"[^a-z0-9áéíóúñ]+", "-", text)
    return text.strip("-") or "documento"


def next_weekday(start_date, weekday_idx):
    days_ahead = weekday_idx - start_date.weekday()
    if days_ahead < 0:
        days_ahead += 7
    return start_date + datetime.timedelta(days=days_ahead)


def build_ics(data):
    now_utc = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    today = datetime.date.today()
    next_sat = next_weekday(today, 5)  # 5 = Saturday
    next_mon = next_weekday(today, 0)  # 0 = Monday
    courses_by_id = {c["id"]: c for c in data["courses"]}

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Universidad Dual//Panel Universitario//ES",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "X-WR-CALNAME:Universidad (Horticultura + Matemática)",
        "X-WR-TIMEZONE:America/Guatemala",
    ]

    # Clases presenciales de sábado (recurrente 18 semanas)
    for c in data["courses"]:
        if c["modality"] == "presencial" and c["start_time"] and c["end_time"]:
            st = c["start_time"].replace(":", "") + "00"
            et = c["end_time"].replace(":", "") + "00"
            dt_start = f"{next_sat.strftime('%Y%m%d')}T{st}"
            dt_end = f"{next_sat.strftime('%Y%m%d')}T{et}"
            lines.extend([
                "BEGIN:VEVENT",
                f"UID:class-{c['id']}@universidad.local",
                f"DTSTAMP:{now_utc}",
                f"DTSTART:{dt_start}",
                f"DTEND:{dt_end}",
                "RRULE:FREQ=WEEKLY;COUNT=18",
                f"SUMMARY:{c['name']} ({c['section']})",
                f"LOCATION:{c['room']}",
                f"DESCRIPTION:Docente: {c['professor']}",
                "END:VEVENT",
            ])

    # Recordatorio semanal de entregas de Matemática (Lunes 23:00 - 23:59)
    lines.extend([
        "BEGIN:VEVENT",
        "UID:math-monday-deadline@universidad.local",
        f"DTSTAMP:{now_utc}",
        f"DTSTART:{next_mon.strftime('%Y%m%d')}T230000",
        f"DTEND:{next_mon.strftime('%Y%m%d')}T235900",
        "RRULE:FREQ=WEEKLY;COUNT=18",
        "SUMMARY:Cierre de entregas semanales — Ed. Física y Matemática (23:59)",
        "DESCRIPTION:Verificar que todas las tareas asincrónicas de la semana estén subidas antes de las 23:59.",
        "END:VEVENT",
    ])

    # Tareas y exámenes pendientes
    for t in data.get("tasks", []):
        if t.get("status") == "entregada" or not t.get("due_date"):
            continue
        date_str = t["due_date"].replace("-", "")
        time_str = (t.get("due_time") or "23:59").replace(":", "") + "00"
        course = courses_by_id.get(t["course_id"], {})
        course_name = course.get("short_name", t["course_id"])
        lines.extend([
            "BEGIN:VEVENT",
            f"UID:task-{t['id']}@universidad.local",
            f"DTSTAMP:{now_utc}",
            f"DTSTART:{date_str}T{time_str}",
            f"DTEND:{date_str}T{time_str}",
            f"SUMMARY:[{t.get('type', 'tarea').upper()}] {course_name}: {t['title']}",
            f"DESCRIPTION:{t.get('notes', '')}",
            "END:VEVENT",
        ])

    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"


class UniHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _send_json(self, payload, status=200):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", 0))
        if not length:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/" or path == "/index.html":
            return self._serve_file(STATIC_DIR / "index.html")

        if path.startswith("/static/"):
            rel = path[len("/static/"):]
            target = (STATIC_DIR / rel).resolve()
            if STATIC_DIR in target.parents and target.is_file():
                return self._serve_file(target)
            self.send_error(404)
            return

        if path == "/api/version":
            stat = DATA_FILE.stat()
            data = load_data()
            exs = data.get("exercises", [])
            return self._send_json({
                "mtime": stat.st_mtime_ns,
                "exercise_count": len(exs),
                "latest_exercise_id": exs[-1]["id"] if exs else None,
            })

        if path == "/api/data":
            data = load_data()
            for c in data["courses"]:
                cdir = BASE_DIR / c["folder_path"]
                md_files = list(cdir.rglob("*.md")) if cdir.exists() else []
                c["files_count"] = len(md_files)
            return self._send_json(data)

        if path == "/api/course-files":
            qs = parse_qs(parsed.query)
            course_id = qs.get("course_id", [""])[0]
            data = load_data()
            course = next((c for c in data["courses"] if c["id"] == course_id), None)
            if not course:
                return self._send_json({"error": "Curso no encontrado"}, 404)
            cdir = BASE_DIR / course["folder_path"]
            allowed_ext = {".md", ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
            files = []
            if cdir.exists():
                for f in sorted(cdir.rglob("*")):
                    if f.is_file() and f.suffix.lower() in allowed_ext:
                        files.append({
                            "name": str(f.relative_to(cdir)),
                            "rel_path": str(f.relative_to(BASE_DIR)),
                            "ext": f.suffix.lower(),
                        })
            return self._send_json({"course": course, "files": files})

        if path == "/api/file-content":
            qs = parse_qs(parsed.query)
            rel_path = qs.get("path", [""])[0]
            if not rel_path:
                return self._send_json({"error": "Falta path"}, 400)
            target = (BASE_DIR / rel_path).resolve()
            if BASE_DIR not in target.parents or not target.is_file():
                return self._send_json({"error": "Archivo no encontrado"}, 404)
            ext = target.suffix.lower()
            if ext == ".md":
                return self._send_json({
                    "type": "markdown",
                    "name": target.name,
                    "rel_path": str(target.relative_to(BASE_DIR)),
                    "content": target.read_text(encoding="utf-8"),
                })
            if ext in {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}:
                mime, _ = mimetypes.guess_type(str(target))
                raw = target.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", mime or "application/octet-stream")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                return
            return self._send_json({"error": "Tipo de archivo no soportado"}, 400)

        if path == "/api/graph":
            data = load_data()
            courses_by_folder = {c["folder_path"]: c for c in data["courses"]}
            nodes = []
            node_by_rel = {}
            by_stem = {}
            career_folders = [
                ("01-Agricola-Horticultura-S5", "horticultura"),
                ("02-Educacion-Fisica-Matematica-S8", "matematica"),
            ]
            for folder_name, career_id in career_folders:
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
                    # Match by exact rel_path or stem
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

            return self._send_json({"nodes": nodes, "edges": edges})

        if path == "/api/export-ics":
            ics_text = build_ics(load_data()).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/calendar; charset=utf-8")
            self.send_header(
                "Content-Disposition", 'attachment; filename="universidad-calendario.ics"'
            )
            self.send_header("Content-Length", str(len(ics_text)))
            self.end_headers()
            self.wfile.write(ics_text)
            return

        self.send_error(404)

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        body = self._read_json()

        if path == "/api/tasks":
            data = load_data()
            action = body.get("action")
            tasks = data.setdefault("tasks", [])
            if action == "add":
                task = body.get("task", {})
                task["id"] = "t-" + uuid.uuid4().hex[:8]
                tasks.append(task)
            elif action == "update":
                task_id = body.get("id")
                for t in tasks:
                    if t["id"] == task_id:
                        t.update(body.get("updates", {}))
                        break
            elif action == "delete":
                task_id = body.get("id")
                data["tasks"] = [t for t in tasks if t["id"] != task_id]
            else:
                return self._send_json({"error": "Acción inválida"}, 400)
            save_data(data)
            return self._send_json({"ok": True, "tasks": data["tasks"]})

        if path == "/api/grades":
            data = load_data()
            action = body.get("action")
            grades = data.setdefault("grades", [])
            if action == "add":
                item = body.get("grade", {})
                item["id"] = "g-" + uuid.uuid4().hex[:8]
                grades.append(item)
            elif action == "update":
                gid = body.get("id")
                for g in grades:
                    if g["id"] == gid:
                        g.update(body.get("updates", {}))
                        break
            elif action == "delete":
                gid = body.get("id")
                data["grades"] = [g for g in grades if g["id"] != gid]
            else:
                return self._send_json({"error": "Acción inválida"}, 400)
            save_data(data)
            return self._send_json({"ok": True, "grades": data["grades"]})

        if path == "/api/study-blocks":
            data = load_data()
            action = body.get("action")
            blocks = data.setdefault("study_blocks", [])
            if action == "add":
                blk = body.get("block", {})
                blk["id"] = "sb-" + uuid.uuid4().hex[:8]
                blocks.append(blk)
            elif action == "delete":
                bid = body.get("id")
                data["study_blocks"] = [b for b in blocks if b["id"] != bid]
            else:
                return self._send_json({"error": "Acción inválida"}, 400)
            save_data(data)
            return self._send_json({"ok": True, "study_blocks": data["study_blocks"]})

        if path == "/api/exercises":
            data = load_data()
            action = body.get("action")
            exercises = data.setdefault("exercises", [])
            required = ("cursoId", "tema", "enunciado", "categoria", "pasos", "respuestaFinal")
            if action in ("add", "import"):
                items = body.get("exercises") if action == "import" else [body.get("exercise", {})]
                if not isinstance(items, list) or not items:
                    return self._send_json({"error": "Se esperaba al menos un ejercicio"}, 400)
                added = []
                for item in items:
                    if not isinstance(item, dict) or any(k not in item for k in required):
                        return self._send_json({"error": "Faltan campos requeridos en el esquema del ejercicio"}, 400)
                    if not isinstance(item.get("pasos"), list) or not item["pasos"]:
                        return self._send_json({"error": "El campo 'pasos' debe ser un arreglo no vacío"}, 400)
                    item = dict(item)
                    if not item.get("id"):
                        item["id"] = "ex-" + uuid.uuid4().hex[:8]
                    # Evitar duplicar IDs si reimportan el mismo
                    exercises = [e for e in exercises if e.get("id") != item["id"]]
                    exercises.append(item)
                    added.append(item)
                data["exercises"] = exercises
                save_data(data)
                return self._send_json({"ok": True, "added": added, "exercises": data["exercises"]})
            elif action == "delete":
                ex_id = body.get("id")
                data["exercises"] = [e for e in exercises if e.get("id") != ex_id]
                save_data(data)
                return self._send_json({"ok": True, "exercises": data["exercises"]})
            else:
                return self._send_json({"error": "Acción inválida"}, 400)

        if path == "/api/create-doc":
            course_id = body.get("course_id", "")
            tpl_key = body.get("template", "guia")
            title = body.get("title", "").strip() or "Nuevo documento"
            data = load_data()
            course = next((c for c in data["courses"] if c["id"] == course_id), None)
            if not course or tpl_key not in TEMPLATE_MAP:
                return self._send_json({"error": "Parámetros inválidos"}, 400)
            tpl_file = TEMPLATES_DIR / TEMPLATE_MAP[tpl_key]
            content = tpl_file.read_text(encoding="utf-8")
            content = content.replace("- **Materia:** ", f"- **Materia:** {course['name']} ")
            content = content.replace("- **Tema:** ", f"- **Tema:** {title} ")
            content = content.replace("- **Título de la tarea:** ", f"- **Título de la tarea:** {title} ")

            sub_dir = BASE_DIR / course["folder_path"] / "practicas-y-tareas"
            sub_dir.mkdir(parents=True, exist_ok=True)
            filename = f"{tpl_key}-{slugify(title)}.md"
            dest = sub_dir / filename
            if dest.exists():
                filename = f"{tpl_key}-{slugify(title)}-{uuid.uuid4().hex[:4]}.md"
                dest = sub_dir / filename
            dest.write_text(content, encoding="utf-8")
            schedule_sync()
            return self._send_json({"ok": True, "path": str(dest), "name": dest.name})

        self.send_error(404)

    def _serve_file(self, file_path: Path):
        mime, _ = mimetypes.guess_type(str(file_path))
        raw = file_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def main():
    server = ThreadingHTTPServer((HOST, PORT), UniHandler)
    print(f"Panel Universitario corriendo en http://{HOST}:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    main()
