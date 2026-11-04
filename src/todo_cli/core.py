"""Domain model and JSON persistence for todo lists."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from pathlib import Path


class TaskNotFoundError(KeyError):
    """Raised when a task id does not exist in the list."""


@dataclass
class Task:
    id: int
    title: str
    done: bool = False


@dataclass
class TodoList:
    tasks: list[Task] = field(default_factory=list)
    # Ids are never reused, so a removed id cannot silently point at a new task.
    next_id: int = 1

    def add(self, title: str) -> Task:
        title = title.strip()
        if not title:
            raise ValueError("title must not be empty")
        task = Task(id=self.next_id, title=title)
        self.next_id += 1
        self.tasks.append(task)
        return task

    def get(self, task_id: int) -> Task:
        for task in self.tasks:
            if task.id == task_id:
                return task
        raise TaskNotFoundError(task_id)

    def complete(self, task_id: int) -> Task:
        task = self.get(task_id)
        task.done = True
        return task

    def remove(self, task_id: int) -> Task:
        task = self.get(task_id)
        self.tasks.remove(task)
        return task

    def pending(self) -> list[Task]:
        return [t for t in self.tasks if not t.done]

    @classmethod
    def load(cls, path: Path) -> TodoList:
        if not path.exists():
            return cls()
        raw = json.loads(path.read_text(encoding="utf-8"))
        tasks = [Task(**item) for item in raw["tasks"]]
        # Files written before next_id existed fall back to the highest id seen.
        next_id = raw.get("next_id", max((t.id for t in tasks), default=0) + 1)
        return cls(tasks=tasks, next_id=next_id)

    def save(self, path: Path) -> None:
        payload = {"next_id": self.next_id, "tasks": [asdict(t) for t in self.tasks]}
        # Write to a sibling temp file first so a crash never leaves a half-written list.
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        tmp.replace(path)
