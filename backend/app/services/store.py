from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from typing import Any

from app.config import settings
from app.models.schemas import TaskRecord


class TaskStore:
    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.RLock()
        self.data: dict[str, TaskRecord] = {}
        self._load()

    def _load(self):
        if not self.path.exists():
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            self.data = {k: TaskRecord.model_validate(v) for k, v in raw.items()}
        except Exception:
            self.data = {}

    def _save(self):
        payload = {k: v.model_dump() for k, v in self.data.items()}
        self.path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    def create(self, record: TaskRecord):
        with self.lock:
            self.data[record.task_id] = record
            self._save()

    def get(self, task_id: str) -> TaskRecord | None:
        with self.lock:
            return self.data.get(task_id)

    def list(self) -> list[TaskRecord]:
        with self.lock:
            return sorted(self.data.values(), key=lambda x: x.created_at, reverse=True)

    def update(self, task_id: str, **kwargs: Any):
        with self.lock:
            task = self.data[task_id]
            for k, v in kwargs.items():
                setattr(task, k, v)
            task.updated_at = time.time()
            self._save()

    def append_log(self, task_id: str, message: str):
        ts = time.strftime("%H:%M:%S")
        line = f"[{ts}] {message}"
        with self.lock:
            task = self.data[task_id]
            task.logs.append(line)
            if len(task.logs) > 800:
                task.logs = task.logs[-800:]
            task.updated_at = time.time()
            self._save()


store = TaskStore(settings.db_path)
