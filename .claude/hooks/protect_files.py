"""PreToolUse hook: refuse edits to secrets, the lockfile and git internals.

Exit code 2 blocks the tool call and sends stderr back to Claude as the reason.
"""

import json
import sys
from pathlib import PurePath

PROTECTED_NAMES = {"uv.lock"}
PROTECTED_PREFIXES = (".env",)
PROTECTED_DIRS = {".git", ".venv"}


def is_protected(file_path: str) -> bool:
    path = PurePath(file_path)
    if path.name in PROTECTED_NAMES or path.name.startswith(PROTECTED_PREFIXES):
        return True
    return any(part in PROTECTED_DIRS for part in path.parts)


def main() -> int:
    event = json.load(sys.stdin)
    file_path = event.get("tool_input", {}).get("file_path", "")
    if file_path and is_protected(file_path):
        print(
            f"{file_path} is protected. Secrets, uv.lock (use `uv add`/`uv sync`) and "
            ".git/.venv must not be edited directly.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
