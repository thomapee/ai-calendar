"""PostToolUse hook: auto-fix and format any Python file Claude just edited.

Never blocks: formatting is a convenience, the Stop hook is the real gate.
"""

import json
import subprocess
import sys


def main() -> int:
    event = json.load(sys.stdin)
    file_path = event.get("tool_input", {}).get("file_path", "")
    if not file_path.endswith(".py"):
        return 0
    ruff = [sys.executable, "-m", "ruff"]
    subprocess.run([*ruff, "check", "--fix", "--quiet", file_path], check=False)
    subprocess.run([*ruff, "format", "--quiet", file_path], check=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
