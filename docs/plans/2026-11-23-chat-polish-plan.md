# Chat formatting and header polish (plan 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI's replies show as formatted text (headings, bold, lists, tables, code, math,
links that open in the browser); 復原 and 重做 are icon buttons; every toast leaves by itself;
opening the AI twice in a row opens one conversation; a message handed to the AI without a key
waits in the message box instead of vanishing.

**Architecture:** Fixes sit where the behaviour belongs, not at call sites: one `Markdown`
component for assistant text; the `Toast` component owns its own timer; `openAi` in `App` owns
the "already opening" guard; the panel owns a pending message as a composer draft;
`lockNavigation` owns what a link click does.

**Tech stack:** as before, plus (approved by the owner: "做最適合的決定") `react-markdown`,
`remark-gfm`, `remark-math`, `rehype-katex`, `katex`, pinned to exact versions. KaTeX's fonts and
CSS are bundled (no CDN); the CSP stays as it is.

**Spec:** [product.md](../product.md) §3 (the chat), "Rules" (nothing nags). Deleted after the
merge.

## Rulings

- **Libraries over our own parser:** tables and math are what Gemini writes for 作業 (seen in
  the plan 5 live run: `###`, `**`, tables, `$Q_3$`); a hand-written parser would be the
  patchwork the owner asked to avoid. react-markdown renders no raw HTML (the default), so a
  reply cannot inject markup.
- **Only the AI's text is Markdown.** The student's own messages stay plain text
  (`MessageText`), so 「*」 or 「$」 they type shows as typed.
- **Links:** a link in a reply opens in the default browser (http/https only) through the main
  process's window-open handler; the app window still never navigates. Remote images are not
  loaded (the CSP blocks them); they show as their alt text.
- **Toast:** every toast closes after 4 s, the timer pauses while the pointer is over it, and
  the × still closes it at once. Errors use the same toast.
- **Icons:** inline SVG components in `ui/icons.tsx` (no icon library), 18 px, `currentColor`;
  the buttons keep `aria-label` 復原 / 重做 and a tooltip with the shortcut.
- **No key:** the handed-over message becomes the composer's draft once a key exists; it is not
  sent automatically.

## Review focus

1. A reply streaming in (live text) with an unclosed table, code fence or `$`: no crash, no
   flicker of the whole transcript.
2. A link to `javascript:`, `file:` or the app's own page in a reply: nothing happens.
3. Very wide tables and long formulas inside the 420 px panel: they scroll, the panel does not.
4. Two toasts in a row (undo twice quickly): the second gets its own 4 s.
5. Clicking 「AI 拆步驟」 twice, or 「問 AI」 then 「AI 拆步驟」, quickly: one new conversation.

---

### Task A: Markdown replies and links

**Files:** create `src/renderer/src/agent/Markdown.tsx` (+ test); modify `Transcript.tsx`
(assistant text and the live reply use it), `src/main/navigation.ts` (+ test), `src/main/index.ts`,
`package.json`.

- [ ] Add the five packages with exact versions (`pnpm add -E`).
- [ ] `Markdown({ text })`: react-markdown with remark-gfm, remark-math, rehype-katex
      (`throwOnError: false`), KaTeX CSS imported once. Elements styled to the app (Tailwind classes
      via `components`): h1–h3 sized for the 420 px panel, lists, `code`/`pre` like today's
      fences, tables with borders inside a horizontally scrolling wrapper, blockquote, `hr`, links
      with `target="_blank" rel="noreferrer"`, images rendered as their alt text. Tests: heading,
      bold, list, GFM table, inline and block math produce the expected elements; raw `<script>`
      / `<img onerror>` in the text render as text, not elements; a `javascript:` link has no
      `href`.
- [ ] `lockNavigation(contents, openExternal)`: the window-open handler opens http(s) URLs with
      `openExternal` (Electron `shell.openExternal`) and always returns deny; other schemes do
      nothing. Tests with a fake.
- [ ] `pnpm check`; commit `feat: show the ai's replies as formatted text`.

### Task B: Header icons, toast, AI entry points

**Files:** create `src/renderer/src/ui/icons.tsx`; modify `ui/AppHeader.tsx`, `ui/Toast.tsx`,
`App.tsx`, `agent/AgentPanel.tsx`, `agent/Composer.tsx`, their tests; `src/main/index.ts`
(`app.setAppUserModelId("tw.ai-calendar.app")` when packaged, so the window groups with the
installed shortcut).

- [ ] Icons `UndoIcon`, `RedoIcon` (curved arrows); 復原 and 重做 become square icon buttons
      (`aria-label`, `title="復原（Ctrl+Z）"` / `"重做（Ctrl+Y）"`), same disabled behaviour.
      Tests find them by label.
- [ ] `Toast` closes itself after 4 s (fake timers), restarts when `message` changes, pauses on
      pointer enter and resumes on leave; × keeps closing at once.
- [ ] `openAi` ignores a call while a previous one is still opening (a ref set until it
      finishes). Test: two quick 「AI 拆步驟」 clicks → `agentNew` once and one send.
- [ ] No key: `AgentPanel` keeps the pending message (does not call `onAutoSent`) until a key
      exists, then hands it to `Composer` as its draft (`draft` prop with a key so the same text
      can be handed twice) and calls `onAutoSent`. Test: 交給 AI without key → key saved → the
      message is in the box, nothing sent.
- [ ] `pnpm check`; commit `feat: icon undo and redo, toasts that leave, steadier ai entry points`.

### Final

- [ ] Docs: product.md §3 (formatted replies, links open in the browser), architecture.md
      (renderer agent: Markdown; navigation opens links externally).
- [ ] Whole-branch review; fixes test-first.
- [ ] Check in the real app (screenshots of a formatted reply, the header, a toast), then
      merge on the owner's word.
