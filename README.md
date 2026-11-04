# todo-cli

A small, fully tested todo CLI. It exists as a **reference project for professional
development with Claude Code**: the code is deliberately simple so the workflow around it
(CLAUDE.md, permissions, hooks, skills, subagents, CI) is easy to study.

- Learning guide: [docs/CLAUDE_CODE_PLAYBOOK.md](docs/CLAUDE_CODE_PLAYBOOK.md)
- Instructions Claude reads every session: [CLAUDE.md](CLAUDE.md)

## Quick start

```bash
uv sync                      # create .venv and install dev tools
uv run todo add buy milk     # -> added #1: buy milk
uv run todo list             # -> [ ] #1 buy milk
uv run todo done 1
uv run todo list --all
```

Tasks are stored in `./todo.json` (override with `--file` or `$TODO_FILE`).

## Checks

```bash
uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest
```

The same commands run in GitHub Actions (`.github/workflows/ci.yml`) and in the
Claude Code `Stop` hook (`.claude/hooks/stop_checks.py`).
