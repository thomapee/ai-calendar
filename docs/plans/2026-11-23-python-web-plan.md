# Python, PDF and the web (plan 5): design and plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a classmate's PC with nothing installed, the AI can read PDF, Word and PowerPoint
教材, make Word, PowerPoint, Excel and PDF files with Chinese text and charts, search the web and
read web pages.

**Architecture:** A private CPython 3.15 (embeddable) with a fixed, hash-pinned set of packages
ships in the installer and is first on `PATH` for the agent's PowerShell. Two Electron-backed
tools render HTML to PDF and read web pages in a hidden, sandboxed window. A search tool calls
Gemini with Google Search grounding using the student's Google key.

**Tech stack:** as before. No npm dependency. Build time downloads (official sources only): the
CPython embeddable zip from python.org (pinned SHA-256) and wheels from PyPI (`--require-hashes`).
Building needs a host Python 3 with pip; students need nothing.

**Spec:** [vision.md](../vision.md) v1 (2: the AI completes assignments; 3: runs programs),
[product.md](../product.md) "Success for the trial" (a finished file they would hand in).
Deleted after the merge.

## Intent

A classmate drops the teacher's `第三章.pdf` into 教材 and asks 「整理第三章重點」: the AI reads it
(text, or page images for slides and scans). 「用這份 Excel 畫成長條圖，寫成 Word 報告」 gives a
`.docx` with a Chinese chart in 產出. 「做成 PDF」 gives a PDF. 「查一下 2026 台灣最低工資」 searches
and cites sources; a pasted link is read.

**Non-goals:** installing more Python packages (no pip in the bundle); other languages' runtimes;
audio and video; images pasted into the chat (later).

**Anti-goals:** touching the student's own Python; Python or matplotlib writing to the home
folder; any page the AI reads sharing cookies or rights with the app.

## Spike results (2026-11-23, scratchpad `py5/`)

- CPython **3.15.2** embeddable (`python-3.15.2-embed-amd64.zip`, 13,740,486 bytes, SHA-256
  `d012f3aa29cf07436dae8aea1fec0fd195c2612a0b059b1f915ae0afb9ad1f62`), all packages have cp315
  wheels: python-docx 1.2.0, python-pptx 1.0.2, openpyxl 3.1.5, pymupdf 1.28.2, pandas 3.1.1,
  matplotlib 3.11.2, pillow 13.0.0, numpy 2.5.5 (+ deps; pinned with hashes in `py5/req.txt`).
- Stripped (tests, `.pyi`, `bin`, RECORD): 195 MB on disk, about **+46 MB** to the installer.
  pandas alone is about 4 MB of that, kept.
- All functions pass with `PATH` reduced to System32, from a path with Chinese and spaces.
  Chinese charts work with a `matplotlibrc` (`font.sans-serif: Microsoft JhengHei, Microsoft
YaHei, SimHei, DejaVu Sans`, `axes.unicode_minus: False`). Python 3.15 prints UTF-8 through
  Pi's pipe by default.
- Pi's PowerShell inherits `process.env`; prepending to `PATH` makes `python` ours. `python3`
  needs a copy of `python.exe` named `python3.exe` (else the Store alias answers).
- Google Search grounding (official docs): Gemini 3+ on a paid key: 5,000 searches a month free,
  then US$14 per 1,000, no free-tier access; Gemini 2.5 Flash: 500 grounded prompts a day free on
  a free key.

## Rulings

- **Python 3.15.2 + the seven packages, `.pyc` built on first use** into `userData\pycache`
  (`PYTHONPYCACHEPREFIX`): +8 MB to precompile is not worth a 1.5 s first import.
- **Env for the agent:** `PATH` = python dir first; `PYTHONNOUSERSITE=1`, `PYTHONUTF8=1`,
  `PYTHONPYCACHEPREFIX`, `MATPLOTLIBRC` (our rc in the python dir), `MPLCONFIGDIR`
  (`userData\matplotlib`). Set in the main process before the session is built; the app itself
  never runs Python.
- **Dev uses the same build:** `pnpm python` makes `build/python/` (gitignored); `pnpm dev` and
  `pnpm package` use it; without it the app works and the prompt says Python is missing.
- **PDF from HTML, not Word:** Word to PDF needs Office. The AI writes HTML (it can embed charts
  as images) and `export_pdf` prints it with Chromium, which has the system's Chinese fonts.
- **Search model:** `gemini-2.5-flash` with `google_search`, so a free key works (500 a day).
  The model id is one constant; an API error reaches the AI as a plain Chinese message. Search is
  only offered when a Google key is saved.
- **Reading pages locally** in a hidden window (free, runs the page's JavaScript), not Gemini's
  URL context (paid input tokens).

## Review focus

1. A classmate with their own Python, or the Store alias: `python`, `python3`, `pip` behaviour.
2. The HTML the AI prints or the page it reads tries to navigate, open windows, download, or
   reach `file://` / the app: nothing leaks and the main window is untouched.
3. A huge or never-finishing page; a PDF export of a long HTML file: time limits, size limits.
4. A free Gemini key, a key without billing, no Google key at all: search fails politely.
5. The installed app in `Program Files`-like read-only location: no writes beside python.exe.

---

### Task 1: Bundled Python

**Files:** create `scripts/fetch-python.mjs`, `build/python-requirements.txt`,
`build/matplotlibrc`; modify `package.json` (`"python"`, `package` runs it when `build/python`
is missing), `electron-builder.yml` (`extraResources: build/python → python`), `.gitignore`
(`/build/python/`), `src/main/agent/` (a pure `pythonEnv(pythonDir, userData, env)` with tests,
the prompt), `src/main/index.ts`, `scripts/check-packaged.mjs`.

- [ ] `fetch-python.mjs` (Node 24, no dependency): download the zip to a cache, check SHA-256,
      extract (PowerShell `Expand-Archive`), write `python315._pth`, install the requirements
      with a host Python's pip (`--require-hashes --no-deps --only-binary=:all: --platform
    win_amd64 --python-version 3.15 --implementation cp --target`), strip as the spike did,
      copy `python.exe` to `python3.exe`, copy the matplotlibrc in, then run a smoke import of
      all seven packages with the bundled `python.exe`. Clear errors when no host Python is found.
- [ ] `pythonEnv` returns the env additions above (PATH prepended, not replaced); test it. In
      `main/index.ts` apply it when the python dir exists (`process.resourcesPath\python`
      packaged, `build\python` in dev).
- [ ] `systemPrompt` appends, when Python is there, the facts: `python` is Python 3.15 with these
      packages, no others can be installed; read PDF with pymupdf (and render pages to PNG then
      `read` them when the text is empty or the slides are visual); Word/PowerPoint/Excel with
      python-docx/python-pptx/openpyxl; charts with matplotlib (Chinese already set; save PNG);
      when missing: 「這台電腦沒有 Python」. Tests for both.
- [ ] `check-packaged.mjs` also runs the packaged `resources\python\python.exe` importing all
      seven packages.
- [ ] Commit `feat: bundle python for the ai`.

### Task 2: PDF export and the web

**Files:** create `src/main/browser/` (hidden-window helpers: `printToPdf`, `readPage`, with
Electron injected), `src/main/agent/tools/web.ts`, `pdf.ts`; modify tools index, `agent.ts` deps,
`main/index.ts`, `shared/agent.ts` labels, prompt.

- [ ] `export_pdf {htmlPath, pdfPath, landscape?}` (label 匯出 PDF): paths inside the 工作資料夾,
      `pdfPath` not inside a 教材 (same guard as `write`); hidden window with `sandbox`, no
      preload, JavaScript off, navigation and new windows denied, its own session partition;
      `printToPDF` A4 with backgrounds; 60 s limit. Result: 「已匯出 PDF：<path>」.
- [ ] `read_webpage {url}` (label 讀取網頁): http(s) only; hidden window in a separate
      non-persistent partition, JavaScript on, downloads, permissions and new windows denied;
      wait for load plus a short settle, 30 s limit; returns title, final URL and `innerText`
      trimmed to 40,000 characters.
- [ ] `web_search {query}` (label 搜尋網路): offered only with a Google key; `generateContent` on
      `gemini-2.5-flash` with `tools: [{google_search: {}}]`; returns the answer and a numbered
      source list (title, URL). Errors → 「搜尋失敗：…」 in Chinese. Tested with an injected fetch.
- [ ] Prompt: when to search, cite sources, read links the student pastes, make PDFs through
      HTML and `export_pdf`.
- [ ] Commit `feat: let the ai export pdf, search the web and read pages`.

### Task 3: Docs, review, installer

- [ ] architecture.md (bundled Python, browser tools, search), product.md §3, install guide
      unchanged unless the size or a step changes.
- [ ] Whole-branch review; fixes with failing tests first.
- [ ] `pnpm package`, `pnpm package:check`; report the installer size.
- [ ] Live check with the owner's key (cost stated first): read a PDF, make a docx with a chart,
      export a PDF, one search.
