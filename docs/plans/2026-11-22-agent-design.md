# AI agent (plan 3A): design

The agent itself, from [product.md](../product.md) §3 and the AI part of "Modular and
customizable". Plan 3B connects it to the app: tools over `actions/`, opening it from a 作業 or a
time range on the week, and breaking 作業 into 步驟. Deleted after the plan is merged; lasting
facts go into product.md and architecture.md.

## Intent

A student opens the AI beside the week or a course and asks for real work: read the 教材,
compute something in PowerShell, write the answer into a 作業's 產出 folder. They watch each
step, stop or redirect it, and can go back to an earlier message, change it and continue, without
losing what came before. It feels like Claude Code or Antigravity, in Traditional Chinese.

**Success:** with their own Gemini key, a student asks 「讀 微積分 的第1章，整理成重點筆記存到
期中報告的產出」, sees the read, the write and the result stream in, edits their first message to
ask for English instead, gets a second answer, and can flip back to the first one.

**Non-goals (3A):** the agent reading or changing 行程, 課程 or 作業 (3B); opening it from a 作業 or
the week (3B); 拆步驟 (3B); images and attachments in chat; MCP and skills; several runs at once.

**Anti-goals:** a confirmation prompt before tools run; academic-integrity lectures; a 教材 file
changed by the agent's own file tools; the API key reaching the renderer.

## Owner decisions

- The chat is a **right-side panel** opened from an 「AI」 button in the header, on the week and the
  課程 page. On the week it takes the 作業 panel's place while open.
- Pi (`@earendil-works/pi-coding-agent`) is the agent; the student's own key; Gemini by default.
- Split into 3A (this) and 3B.

## Approaches considered

1. **Pi embedded in the main process (chosen, decided earlier).** One process tree, Pi's sessions
   give the editable conversation tree, its `tool_call` hook enforces the 教材 line.
2. **Pi as a CLI subprocess over RPC.** Isolates crashes, but adds a second Node process and
   memory, which the owner dislikes.
3. **Our own agent loop.** Full control, but rebuilds what Pi already does well.

## Dependencies (owner approves before install)

- `@earendil-works/pi-coding-agent` **1.6.0**, pinned exactly (MIT, ESM, Node ≥ 22.19; Electron
  45 qualifies).
- `opencc-js` **1.4.2**, pinned (MIT and Apache-2.0): converts model text to Taiwan Traditional
  Chinese for display.
- `@earendil-works/pi-ai` **1.6.0**, pinned, **test only** (already installed with Pi): its fake
  provider (`registerFauxProvider`) scripts model replies, so tests run without a key or cost.

## How it works

**Session setup** (main process, `main/agent/`): `ModelRuntime.create()` with the key set in
memory (`setRuntimeApiKey`); `SettingsManager.inMemory`; a `DefaultResourceLoader` whose agent
folder is `userData/pi` (nothing read from `~/.pi`), with our system prompt as the override and
no appended or context files; working directory = the 工作資料夾 (created if missing); thinking
level from settings; tools `read`, `write`, `edit`, `ls`, `grep`, `find`, `powershell`.

**Conversations** are Pi session files in `userData/conversations/` (`SessionManager.create` /
`open` / `listAll`). One conversation is open at a time; one run at a time. A conversation's
title is the start of its first message.

**Editing an earlier message:** the student clicks 編輯 on one of their messages, changes the
text and sends; the session branches from the entry before that message (`branch`) and prompts.
The old branch stays in the file. Where a message has siblings, a 「‹ 1/2 ›」 switcher shows the
other branch (moving the session's leaf to that branch's last entry).

**While it runs:** text and thinking stream in; each tool call shows as a folded step (name, a
one-line summary such as the file path or the PowerShell command, then its result; `edit` and
`write` show the change). 停止 aborts. Typing and sending while it runs steers the current run.

**教材 line:** an inline extension's `tool_call` hook blocks `write` and `edit` whose path
resolves inside any course's 教材 folder, with the reason 「教材不能修改」. PowerShell is not
parsed; the read-only attribute and the system prompt cover it (see Rulings).

**Keys:** stored per provider in `userData/keys.json`, each encrypted with Electron
`safeStorage`. The renderer only learns whether a key is set. Without a key for the chosen
provider, the panel shows how to add one in 設定.

**Model text:** shown through OpenCC (Simplified/HK → Taiwan Traditional, with phrases),
converted over the whole message so far on every update; Pi keeps the original.

**Events to the renderer** (one IPC channel): a conversation's messages as a view model on open,
then live updates: text and thinking deltas, tool start and end, message end, run settled,
error, and usage (tokens and cost so far).

## Settings (設定 → AI)

- Model: a list from Pi's catalog of providers with a key set, defaulting to
  `google/gemini-4-hydrogen`.
- API keys: per provider, paste and save (shows 已設定 and 移除).
- System prompt: shown in full, editable, with 還原預設. The default (Traditional Chinese)
  says who the student is, that the 工作資料夾 holds 課程 folders with 教材 (never changed) and
  作業 folders with 附件 and 產出, that answers go into 產出, that PowerShell is the shell, and to
  finish the work fully.
- 思考程度: 關 / 低 / 中 / 高 (Pi's thinking levels).
- Each conversation shows its cost so far in small text.

## Screens

- **Header:** an 「AI」 toggle beside 設定.
- **Panel** (about 420 px): a top row with the conversation's title (a menu listing
  conversations, newest first, and 新對話); the transcript; a composer (Enter sends, Shift+Enter
  for a new line) with 停止 while running. Empty state: 「交給 AI 的事，例如：讀第1章教材整理重點」.

## Rulings (my calls, the owner may overrule)

- PowerShell writes into 教材 are not blocked by parsing commands (fragile); the read-only
  attribute stops ordinary writes, `-Force` can override it. The system prompt forbids it.
- One run at a time across the app; switching conversation is allowed only while idle.
- Conversation files stay in `userData/conversations/` (the provisional choice in product.md).
- OpenCC converts display only; the conversation file keeps the model's original text.

## Left to the builder

Component split, the exact view-model shapes, how a step's result is summarized, panel width
memory, and the default system prompt's wording beyond the points above.

## Verification

Unit tests drive real Pi sessions with the fake provider (scripted text, thinking and tool
calls); one live run with the
owner's Gemini key at the end (about US$0.03, stated before running).
