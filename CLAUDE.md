# todo-cli

Python 3.12+ CLI managed with **uv** (never call `pip` directly). Source in `src/todo_cli/`,
tests in `tests/`. Learning notes for humans live in `docs/CLAUDE_CODE_PLAYBOOK.md`.

## Commands
- Install / refresh env: `uv sync`
- Tests: `uv run pytest` (single test: `uv run pytest tests/test_core.py::test_name`)
- Lint + format: `uv run ruff check --fix . && uv run ruff format .`
- Types: `uv run mypy` (strict mode, covers src and tests)
- Run the CLI: `uv run todo <add|list|done|rm> ...`
- Add a dependency: `uv add <pkg>` (dev-only: `uv add --dev <pkg>`). Ask before adding any.

## How to work here
- Bug fixes are test-first: write a failing test that reproduces the bug, show it failing,
  then fix. Report the actual command output as evidence, not "tests pass".
- Keep `core.py` free of I/O other than `load`/`save`; printing and exit codes belong in `cli.py`.
- Every public function has type hints; mypy strict must stay clean.
- Commits: small, imperative subject (`Fix id reuse after removing last task`), one concern each.
  Work on a branch, never commit straight to `main` once a remote exists.

## Gotchas
- The task file is written atomically via a `.tmp` sibling + `replace`; keep that pattern.
- Task ids come from the persisted `next_id` counter and are never reused. Old files without
  `next_id` fall back to max id + 1 in `TodoList.load`.
- Hooks in `.claude/settings.json` auto-format edited `.py` files and run all checks when
  Claude stops; a failing check is reported back to Claude and must be fixed, not bypassed.
- This is a Windows machine; hook scripts are Python (not bash) so they stay portable.
