"""Command-line entry point: `todo add|list|done|rm`."""

from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Sequence
from pathlib import Path

from todo_cli.core import TaskNotFoundError, TodoList

DEFAULT_FILE = "todo.json"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="todo", description="Manage a simple todo list.")
    parser.add_argument(
        "--file",
        type=Path,
        default=Path(os.environ.get("TODO_FILE", DEFAULT_FILE)),
        help="JSON file to store tasks in (default: $TODO_FILE or ./todo.json)",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    add = sub.add_parser("add", help="add a task")
    add.add_argument("title", nargs="+")

    ls = sub.add_parser("list", help="list tasks")
    ls.add_argument("--all", action="store_true", help="include completed tasks")

    done = sub.add_parser("done", help="mark a task as done")
    done.add_argument("id", type=int)

    rm = sub.add_parser("rm", help="remove a task")
    rm.add_argument("id", type=int)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    todos = TodoList.load(args.file)

    try:
        if args.command == "add":
            task = todos.add(" ".join(args.title))
            print(f"added #{task.id}: {task.title}")
        elif args.command == "list":
            shown = todos.tasks if args.all else todos.pending()
            if not shown:
                print("nothing to do")
            for task in shown:
                mark = "x" if task.done else " "
                print(f"[{mark}] #{task.id} {task.title}")
            return 0
        elif args.command == "done":
            task = todos.complete(args.id)
            print(f"completed #{task.id}: {task.title}")
        elif args.command == "rm":
            task = todos.remove(args.id)
            print(f"removed #{task.id}: {task.title}")
    except TaskNotFoundError:
        print(f"error: no task with id {args.id}", file=sys.stderr)
        return 1
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    todos.save(args.file)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
