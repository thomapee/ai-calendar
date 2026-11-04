"""Stop hook: run lint, types and tests before Claude is allowed to finish.

On failure, exit 2 with the output on stderr so Claude sees it and keeps working.
`stop_hook_active` is true when Claude is already continuing because of this hook;
we then let it stop to avoid an endless loop and leave the failure for the human.
"""

import json
import subprocess
import sys

CHECKS = [
    ("ruff lint", ["-m", "ruff", "check", "."]),
    ("ruff format", ["-m", "ruff", "format", "--check", "."]),
    ("mypy", ["-m", "mypy"]),
    ("pytest", ["-m", "pytest", "-q", "-x"]),
]


def main() -> int:
    event = json.load(sys.stdin)
    if event.get("stop_hook_active"):
        return 0

    failures = []
    for name, args in CHECKS:
        result = subprocess.run(
            [sys.executable, *args], capture_output=True, text=True, check=False
        )
        if result.returncode != 0:
            output = (result.stdout + result.stderr).strip()[-2000:]
            failures.append(f"## {name} failed\n{output}")

    if failures:
        print(
            "Checks failed; fix these before finishing:\n\n" + "\n\n".join(failures),
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
