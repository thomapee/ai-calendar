---
name: verify
description: Run the full quality gate (ruff lint, ruff format check, mypy strict, pytest with coverage) and exercise the CLI end to end. Use before committing or when asked to verify a change.
allowed-tools: Bash(uv run *), Bash(git diff *), Bash(git status *)
---

# Verify the current change

Changed files right now:
!`git status --short`

1. Run each gate and keep its real output:
   - `uv run ruff check .`
   - `uv run ruff format --check .`
   - `uv run mypy`
   - `uv run pytest --cov=todo_cli --cov-report=term-missing`
2. Smoke-test the CLI against a throwaway file so the user's `todo.json` is untouched:
   `uv run todo --file .verify-todo.json add smoke test`, then `list --all`, `done 1`, `rm 1`,
   and delete `.verify-todo.json` afterwards.
3. Report a short table: gate, pass/fail, and the key line of output. Quote failures verbatim.
   If a gate fails, say so plainly and propose the fix; do not mark the change as verified.
