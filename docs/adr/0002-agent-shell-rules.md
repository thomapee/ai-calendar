# 0002: AI 代理 shell and write rules

- Status: accepted, 2026-11-20
- Builds on: [0001](0001-google-gemini-runtime.md) (decision 4, approvals)

## Context

AI 代理 runs on Gemini CLI 0.68.0 in its `default` approval mode. Every file write, shell
command and fetch reaches our ACP client as `session/request_permission`, except the commands
Gemini CLI itself judges read-only (below). The owner rule is that approvals ask only what an
ordinary student can judge, phrased as the outcome, and that everything else is decided by code.
A student cannot judge a PowerShell command, but can judge "save 報告.md to 桌面". There is no
Windows sandbox without Docker, so every rule here is enforced by code in Electron main
(`desktop/src/gemini/permissions.ts`, `shell-rules.ts`, `targets.ts`), never by the persona alone.

## Decision

**Writes** (`write_file`, `replace`), judged on every path a tool call names, after resolving
environment variables, `~`, junctions and symlinks (`targetCandidates`):

1. A path that cannot be placed (UNC, device paths) is refused as outside.
2. Inside userData (the Gemini home, tmp and quarantine) or the app's own code: refused
   (`protected`), even when reached through the 工作區.
3. An agent config file: `GEMINI.md`, `AGENTS.md`, `CLAUDE.md`, their `.local.md` forms, and
   anything under `.gemini` or `.agents`, in any case, with a trailing dot or an `:stream`
   suffix: refused (`agent-config`). A silent write there would steer every later session.
4. Inside the 工作區: allowed, unasked.
5. Inside 桌面, 文件 or 下載 (Electron's folders, passed to Gemini CLI as
   `--include-directories`): asked with the save card, `要把「{file}」存到「{folder}」嗎？`
   (owner, 2026-11-20). A call naming more than one such file is refused as unsupported: the
   card names one file.
6. Anywhere else: refused (`outside`).

**Shell commands** (`classifyCommand`), checked in this order:

1. Longer than 2,000 characters: refused (`too-long`): it cannot be shown whole for a decision.
   A command or folder that the display escaping would cut is refused the same way. Invisible
   and bidi characters are shown as `‹U+XXXX›`.
2. Contains `$(`: refused (`subexpression`). The persona tells the agent never to use it.
3. Names a protected folder: its full path with either separator, its path relative to
   `USERPROFILE`, `$env:X`, `%X%` or `${env:X}` for any variable whose value is inside or holds a
   protected folder (so `$env:APPDATA`, `$env:TEMP`, `$env:GEMINI_CLI_HOME`), or
   `ApplicationData`: refused (`protected`). `USERPROFILE` and its parents do not count, since
   naming them is not naming us. A command whose working folder is protected is refused too,
   judged after resolving junctions and 8.3 names (`realpathSync.native`, or the nearest
   existing parent's when the folder does not exist).
4. Installs software (`winget install|upgrade`, `choco|scoop install`, `pip install` in any
   spelling including `python -m pip`, global `npm|pnpm|yarn` installs, `Install-Module`,
   `Install-Package`, `Install-Script`): refused (`install`).
5. Changes system settings (`Set-ExecutionPolicy`, `-ExecutionPolicy Bypass|Unrestricted`,
   `reg add|delete|import|load|unload|restore|copy`, `-Verb RunAs`,
   `schtasks /create|/change|/delete`): refused (`system`).
6. Downloads and runs code (`iex`, `Invoke-Expression`, any `-EncodedCommand` prefix, a pipe
   into `powershell`, `pwsh` or `cmd`): refused (`download-run`).
7. A recursive delete (`Remove-Item`, `rm`, `ri`, `del`, `erase`, `rd`, `rmdir` with `-r…`,
   `-Recurse` or `/s`) whose target is absolute, `~`, `$env:…`, `%…%` or climbs with `..`:
   refused (`recursive-delete`).
8. Read-only: every `|`, `;` or line segment starts with a read-only cmdlet or alias
   (`Get-ChildItem`, `gci`, `ls`, `dir`, `Get-Content`, `gc`, `cat`, `type`, `Select-String`,
   `sls`, `Measure-Object`, `Select-Object`, `Sort-Object`, `Format-Table`, `Format-List`,
   `Out-String`, `Get-Location`, `pwd`, `Test-Path`, `Get-Item`, `Get-Date`, `Write-Output`,
   `echo`, `Resolve-Path`, `Split-Path`, `Join-Path`, `Get-FileHash`), and none of
   `> < & { } @ $ ( ) [ ]`, a backtick, `\\` or `//` appears: runs unasked. Except: one
   that mentions AppData in any spelling (`AppData`, `%APPDATA%`, `$env:LOCALAPPDATA`,
   `Application Data`, `Local Settings`) is refused (`protected`); one with a path holding a
   wildcard (`*`, `?`) or an 8.3 short name (`~1`), or with a later pipe segment that lists or
   reads the paths an earlier one produced (`… | Get-Content`, `Get-ChildItem … | Select-String`),
   asks, since those can reach a protected folder without naming it.
9. Anything else asks with the ask card: the agent's own one-sentence zh-Hant description, the
   outcome (`允許後，這個指令可以改動你電腦上的檔案，也能連上網路。…`), and the command and
   its folder under `詳細`. Focus starts on 拒絕.

**Gemini CLI's own read-only list.** Before a shell command reaches our client, Gemini CLI's
policy engine (`applyShellHeuristics`) turns our admin policy's `ask_user` into `allow` for
commands it knows to be safe when they run inside the 工作區 (its workspace) and their file
arguments stay inside: `dir`, `type`, `echo`, `cd`, `pwd`, `whoami`, `hostname`, `ver`, `vol`,
`systeminfo`, `attrib`, `findstr`, `where`, `sort`, `more`, `Get-ChildItem`, `Get-Content`,
`Get-Location`, `Get-Help`, `Get-Process`, `Get-Service`, `Get-EventLog`, `Select-String`
(0.68.0's `isKnownSafeCommand`). Those never reach `classifyCommand`; contract check C12
(`pnpm desktop:gemini-contract`) shows `dir`, `Get-ChildItem` and `whoami` completing with no
permission request. We accept it: the list only reads, apart from `attrib`, which can change
the attributes of files inside the 工作區, where writes run unasked anyway. The outcome matches
rule 8 and rule 4 of the writes.

**PowerShell 7 stays off the agent's PATH.** Gemini CLI prefers `pwsh.exe` when it is on PATH.
`buildGeminiLaunch` drops every PATH folder that holds `pwsh.exe`, so commands always run in
Windows PowerShell 5.1, the shell every student has and the one the persona, the rules and the
contract are written for.

**Other kinds.** Fetch is allowed (Gemini CLI refuses private hosts itself; contract C9).
Delete, move, mode switches and unknown kinds are refused as unsupported. A reply always picks
the `allow_once` or `reject_once` option; there is no "always allow".

Every refusal shows under the tool row's `詳細` in plain zh-Hant (the copy table in the plan
and `src/lib/agent-labels.ts`). Main logs each decision as kind and verdict only.

## Why

- **Read-only runs unasked** because asking before `dir` teaches students to click 允許執行
  without reading, and reading cannot hurt them.
- **Installs are refused, not asked**, because a student cannot judge a package, and an install
  outlives the conversation. The cost: the agent cannot make .docx or .pptx files in the trial
  (they need `python-docx` and the like); the persona offers .md instead.
- **System changes, download-and-run and wide recursive deletes are refused** because their
  outcome cannot be phrased so a student can judge it, and undoing them is not possible from the
  app.
- **Writes to 桌面, 文件 and 下載 ask** because students hand work in from there and can judge
  one file in one folder; other folders hold things they did not choose.
- **Other commands ask** because running code is the agent's job (owner: it must be able to run
  shell commands and code), and the outcome sentence says what allowing means.

## Consequences

- Adjacent spellings of the refused cases are refused too; a few harmless commands ask.
- A Gemini CLI upgrade can change the built-in read-only list or the shell it picks; the
  contract (C11, C12) is re-run on every upgrade.
- .docx and .pptx deliverables wait for a later decision (product.md, Open questions).
