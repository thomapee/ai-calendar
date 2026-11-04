# Claude Code Playbook: professional development workflow

A practical guide to developing software *properly* with Claude Code, built around the
reference project in this repository. Every concept below has a concrete file here you can
open and change.

Sources: the official docs at code.claude.com (best-practices, memory, settings,
permissions, hooks-guide, skills, sub-agents, permission-modes, read Nov 2026), plus what was
verified hands-on while building this repo.

---

## 1. Mental model

Claude Code is an agent that reads your repo, runs commands and edits files in a loop.
Output quality depends on three things you control:

| Lever | What it is | Where it lives here |
|---|---|---|
| **Context** | What Claude knows at the start of every session | `CLAUDE.md`, `.claude/rules/` |
| **Verification** | Something Claude can run that returns pass/fail | tests, ruff, mypy, `Stop` hook, `/verify` |
| **Guardrails** | What it may and may not do, enforced deterministically | `.claude/settings.json` permissions + hooks |

Key rule from the docs: **CLAUDE.md is advisory; hooks and deny rules are enforced.** If you
find yourself writing "ALWAYS" or "NEVER" in CLAUDE.md for the third time, turn it into a hook.

---

## 2. Toolchain installed on this machine

| Tool | Version | Why |
|---|---|---|
| Claude Code CLI | 2.1.318 (`npm i -g @anthropic-ai/claude-code`) | Run `claude` in any terminal, headless mode, CI |
| Git | 2.55 | `init.defaultBranch=main`, `core.autocrlf=input` set globally |
| uv | 0.13 | Python env + dependency manager (replaces pip/venv/poetry) |
| Python | 3.14 | Runtime |
| Node / npm | 24 / 11 | Needed for the CLI and JS projects |
| ripgrep (`rg`) | 15.2 | Fast code search; Claude uses it heavily |
| VS Code | installed | Install the "Claude Code" extension for inline diffs |
| GitHub CLI (`gh`) | 2.103 (portable, `%LOCALAPPDATA%\Programs\gh`) | Lets Claude open PRs and read review comments |

First-time setup per machine:

```bash
gh auth login          # once gh is installed: lets Claude push branches / open PRs
claude                 # first run: sign in with your Claude account
```

---

## 3. Anatomy of a Claude-ready repository

```
CLAUDE.md                     # project memory: commands, conventions, gotchas (<200 lines)
CLAUDE.local.md               # your personal notes for this repo (gitignored)
.claude/
  settings.json               # shared team config: permissions + hooks (COMMIT this)
  settings.local.json         # personal overrides (gitignored, auto-written by "don't ask again")
  hooks/*.py                  # hook scripts referenced from settings.json
  skills/verify/SKILL.md      # custom skill -> /verify
  agents/code-reviewer.md     # custom subagent
  rules/*.md                  # (optional) path-scoped rules with `paths:` frontmatter
.github/workflows/ci.yml      # same checks as the Stop hook, run on every push/PR
```

### CLAUDE.md: what goes in

Test for each line: *"Could Claude find this by reading the code, and would it actually go
look?"* If yes to both, delete the line. Keep:

- exact build / test / lint commands (including how to run **one** test)
- conventions that are not obvious from code (layering rules, commit style)
- gotchas and decisions ("ids are never reused, see `next_id`")
- what to **ask** about before doing (adding dependencies)

Tools: `/init` drafts one from the codebase, `/memory` opens it, `/context` shows what was
loaded. Import other files with `@path/to/file` (still costs context: imports are inlined).

Locations, broad → specific: `~/.claude/CLAUDE.md` (all your projects) → `./CLAUDE.md`
(team, committed) → `./CLAUDE.local.md` (you only). Subdirectory CLAUDE.md files load on demand
when Claude works in that folder.

---

## 4. The core loop

The docs don't prescribe one rigid sequence; this loop combines their guidance and is what
was used to build this repo:

1. **Explore** – "Read `src/todo_cli/` and explain how persistence works. Don't change
   anything yet." For broad searches Claude delegates to the read-only *Explore* subagent so
   your main context stays clean.
2. **Plan** – press `Shift+Tab` until *plan mode*, or start the prompt with `/plan`. Claude
   researches and proposes; nothing is edited until you approve. `Ctrl+G` edits the plan.
   Skip this for one-line fixes; use it for anything touching more than ~2 files.
3. **Specify done** – give Claude a pass/fail check: "write a failing test that reproduces
   it, then fix it".
4. **Implement test-first** – red → green → refactor (see the worked example in §9).
5. **Verify with evidence** – ask for the command *and* its output, not "tests pass".
   `/verify` (our skill) runs every gate plus a CLI smoke test.
6. **Independent review** – a fresh context catches what the author misses: run the
   `code-reviewer` subagent, `/code-review`, or open a new session. Tell reviewers to skip
   style (ruff handles it) or they invent work.
7. **Commit / PR** – small commits on a branch; "commit this with a descriptive message",
   then "open a PR". Claude writes the message from the diff.

### Writing good prompts

| Weak | Strong |
|---|---|
| "fix the bug" | "`todo add` after `rm` of the last task reuses its id. Write a failing test in `tests/test_core.py`, then fix `TodoList.add`." |
| "add tests" | "Add tests for `TodoList.load` with a file missing `next_id`. Don't mock the filesystem; use `tmp_path`." |
| "make it better" | "Refactor `cli.main` so each subcommand is its own function. Behavior must not change; existing tests are the check." |

Name the file, the symptom, the constraint and what "done" means.

### Steering mid-task

- `Esc` – stop now, keep the work so far. `Esc Esc` or `/rewind` – roll back to a checkpoint.
- After **two** failed corrections: `/clear` and write a better prompt; a polluted context
  rarely recovers.
- `/btw <question>` – side question without polluting history.

---

## 5. Context management

- `/clear` between unrelated tasks (biggest single quality win).
- `/compact keep the API changes and test commands` – focused summary when a long task must
  continue. CLAUDE.md is re-read after compaction; instructions given only in chat are not.
- `/rename feature-x` then later `claude --resume feature-x`; `claude --continue` resumes the
  latest session.
- `/usage` shows where tokens went; `/effort low|high|max` trades speed for depth;
  the word `ultrathink` in a prompt raises effort for one turn.
- Delegate wide reading to subagents: their file dumps stay in *their* context; you get only
  the conclusion.

---

## 6. Permissions and modes

`.claude/settings.json` in this repo:

- **allow** – safe, frequent commands: `uv run pytest *`, `uv run ruff *`, `git diff *`,
  `git commit *` … no prompts for these.
- **ask** – outward-facing or hard to undo: `git push *`, `uv add *`, `gh pr create *`.
- **deny** – never: reading `.env`, `git push --force`, `git reset --hard`, `rm -rf`.

Evaluation order is **deny → ask → allow**, first match wins; an allow can't override a deny.
Arrays merge across files. Precedence: managed > CLI flags > `settings.local.json` >
`settings.json` > `~/.claude/settings.json`. Check what loaded with `/status`.

Limits to know: `Bash(curl *)` doesn't stop `sh -c 'curl …'`, and a `Read` deny doesn't stop a
script from opening the file. For real isolation use the sandbox or a container.

Modes (cycle with `Shift+Tab`): **default** (ask per rule), **acceptEdits** (file edits
auto-approved), **plan** (read-only until approved), **auto**, **dontAsk** (headless: anything
not allowed is refused). Deny rules hold in every mode.

---

## 7. Hooks: deterministic guardrails

Hooks are shell commands that run on lifecycle events. Exit code `0` = fine, `2` = **block**
and send stderr to Claude, anything else = non-blocking error. Ours are Python so they run
identically on Windows, macOS and Linux:

| Event | Script | Effect |
|---|---|---|
| `PreToolUse` (`Edit\|Write`) | `protect_files.py` | Blocks edits to `.env*`, `uv.lock`, `.git/`, `.venv/` |
| `PostToolUse` (`Edit\|Write`) | `format_file.py` | `ruff check --fix` + `ruff format` on the edited `.py` file |
| `Stop` | `stop_checks.py` | Runs ruff, mypy, pytest; on failure exits 2 so Claude must keep fixing |

The `Stop` hook honors `stop_hook_active` so it can't loop forever. Test a hook without
Claude by piping the event JSON into it:

```bash
echo '{"tool_input":{"file_path":".env"}}' | uv run python .claude/hooks/protect_files.py; echo $?
```

`/hooks` shows the hooks that loaded. Other useful events: `SessionStart` (inject context),
`UserPromptSubmit`, `Notification` (desktop alert when Claude needs you), `PreCompact`.

---

## 8. Skills, subagents, MCP

**Skills** (`.claude/skills/<name>/SKILL.md`) are reusable procedures invoked as `/name`, or
picked up automatically when the `description` matches the task. Frontmatter: `name`,
`description`, `allowed-tools`, `disable-model-invocation`, `context: fork`, `model`.
`` !`cmd` `` lines run *before* Claude reads the skill (our `/verify` injects
`git status`). The older `.claude/commands/*.md` still work, but new work should use skills.

**Subagents** (`.claude/agents/*.md`) run in their own context with their own tool allowlist
and model. `code-reviewer` here is read-only and runs on Sonnet: cheap, focused,
unbiased by the authoring conversation. Invoke: "use the code-reviewer agent on my diff".
Built-ins: *Explore* (read-only search), *Plan*, *general-purpose*.

**MCP servers** connect external systems (GitHub, databases, Sentry, browsers) as tools:
`claude mcp add <name> -- <command>`; project-shared servers go in `.mcp.json`.

---

## 9. Worked example from building this repo (real, not hypothetical)

1. First draft of `TodoList.add` used `max(existing ids) + 1` under a comment claiming ids are
   never reused, but removing the *last* task made its id come back.
2. **Red:** two tests were written first – `test_ids_are_not_reused_after_removing_the_last_task`
   and `test_id_counter_survives_save_and_load`. Output: `2 failed, 9 passed`.
3. **Green:** added a persisted `next_id` counter, with a fallback for old files. Output:
   `11 passed`; ruff and mypy clean.
4. **The Stop hook caught the author:** on its first run it rejected
   `.claude/hooks/stop_checks.py` itself for formatting. Fixed with `ruff format`, rerun → exit 0.
   That is the point of enforcement: the gate doesn't care who wrote the code.

---

## 10. Git, PRs, CI and headless use

- Branch per task: "create a branch `fix/id-reuse`, fix it, commit". Never let Claude commit
  to `main` once there's a remote; protect `main` with a GitHub branch rule.
- Parallel work: `claude -w feature-auth` starts a session in its own **git worktree**, so two
  Claude sessions never touch the same files. List files like `.env` to copy in
  `.worktreeinclude`.
- CI (`.github/workflows/ci.yml`) runs the exact Stop-hook gates on Ubuntu and Windows, and
  `uv sync --locked` fails if `uv.lock` is stale.
- Headless / scripting:
  ```bash
  claude -p "Run the tests and summarize failures" --allowedTools "Bash(uv run pytest *)" --permission-mode dontAsk --max-turns 10
  ```
- `/batch <mechanical change>` splits a big rename or migration into parallel worktrees/PRs.

---

## 11. Anti-patterns

- A 600-line CLAUDE.md nobody prunes → Claude ignores half of it. Keep it under 200 lines.
- Accepting "all tests pass" without seeing output.
- One endless session for unrelated tasks → `/clear` instead.
- Correcting the same mistake 3+ times in chat → fix CLAUDE.md or add a hook.
- `--dangerously-skip-permissions` outside a disposable container.
- Letting the author review its own work in the same context.

---

## 12. Cheat sheet

| Keys / command | Does |
|---|---|
| `Shift+Tab` | cycle permission mode (default → acceptEdits → plan …) |
| `Esc` / `Esc Esc` | interrupt / rewind |
| `@file` in a prompt | attach a file to context |
| `!cmd` in the prompt box | run a shell command directly |
| `/init` `/memory` `/context` | create / edit / inspect project memory |
| `/clear` `/compact` `/btw` | context hygiene |
| `/hooks` `/permissions` `/status` | inspect config |
| `/agents` | create/manage subagents |
| `/code-review` `/security-review` | built-in reviews |
| `/verify` | this repo's quality gate skill |
| `claude -c` / `claude -r name` | continue / resume |
| `claude -w name` | new worktree session |
| `claude -p "..."` | headless one-shot |

## 13. Exercises (do these in order)

1. Run `claude` in this folder and ask: "What are the rules for working in this repo?" –
   confirm it answers from CLAUDE.md.
2. Ask for a feature in plan mode: "Add `todo edit <id> <title>`". Review the plan, approve,
   insist on tests first, and watch the Stop hook gate the finish.
3. Ask Claude to edit `.env` and watch the PreToolUse hook block it.
4. Run `/verify`, then "use the code-reviewer agent on the diff".
5. Commit on a branch, create a GitHub repo with `gh repo create`, push, open a PR, and
   watch CI run.
