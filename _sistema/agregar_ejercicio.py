#!/usr/bin/env python3
"""Agrega o actualiza un ejercicio resuelto en _sistema/data.json."""

import json
import sys
import uuid
from pathlib import Path

DATA_FILE = Path(__file__).resolve().parent / "data.json"
REQUIRED = ("cursoId", "tema", "enunciado", "categoria", "pasos", "respuestaFinal")


def main():
    raw = sys.stdin.read().strip() if len(sys.argv) < 2 else Path(sys.argv[1]).read_text(encoding="utf-8").strip()
    if not raw:
        print("Error: pasa el JSON por stdin o como ruta de archivo.", file=sys.stderr)
        sys.exit(1)

    payload = json.loads(raw)
    items = payload if isinstance(payload, list) else [payload]

    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    exercises = data.setdefault("exercises", [])

    added_ids = []
    for item in items:
        missing = [k for k in REQUIRED if k not in item]
        if missing:
            print(f"Error: faltan campos {missing}", file=sys.stderr)
            sys.exit(1)
        if not isinstance(item.get("pasos"), list) or not item["pasos"]:
            print("Error: 'pasos' debe ser una lista no vacía.", file=sys.stderr)
            sys.exit(1)
        ex = dict(item)
        if not ex.get("id"):
            ex["id"] = "ex-" + uuid.uuid4().hex[:8]
        if not ex.get("guia"):
            ex["guia"] = "Guía 1"
        exercises = [e for e in exercises if e.get("id") != ex["id"]]
        exercises.append(ex)
        added_ids.append(ex["id"])

    data["exercises"] = exercises
    DATA_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    try:
        from auto_sync_github import sync_now
        sync_now()
    except Exception:
        pass
    print("OK:", ", ".join(added_ids))


if __name__ == "__main__":
    main()
