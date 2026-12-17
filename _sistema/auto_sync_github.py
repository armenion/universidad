#!/usr/bin/env python3
"""Exporta docs/ y hace commit + push automático a GitHub si existe remoto 'origin'."""

import subprocess
import sys
import threading
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
EXPORTER = Path(__file__).resolve().parent / "exportar_estatico.py"

_lock = threading.Lock()
_timer = None


def sync_now():
    with _lock:
        try:
            subprocess.run(
                [sys.executable, str(EXPORTER)],
                cwd=str(BASE_DIR),
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            has_origin = subprocess.run(
                ["git", "remote", "get-url", "origin"],
                cwd=str(BASE_DIR),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            ).returncode == 0
            if not has_origin:
                return

            status = subprocess.check_output(
                ["git", "status", "--porcelain"],
                cwd=str(BASE_DIR),
                text=True,
            ).strip()
            if not status:
                return

            subprocess.run(["git", "add", "-A"], cwd=str(BASE_DIR), check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            subprocess.run(
                ["git", "commit", "-m", "Auto-sync desde Panel Universitario"],
                cwd=str(BASE_DIR),
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            subprocess.run(
                ["git", "push", "origin", "main"],
                cwd=str(BASE_DIR),
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except Exception:
            pass


def schedule_sync(delay_seconds=8.0):
    global _timer
    with _lock:
        if _timer is not None:
            _timer.cancel()
        _timer = threading.Timer(delay_seconds, sync_now)
        _timer.daemon = True
        _timer.start()


if __name__ == "__main__":
    sync_now()
