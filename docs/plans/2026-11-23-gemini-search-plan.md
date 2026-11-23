# Search like the Gemini app (plan 8)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The main Gemini model searches Google and reads links itself, server-side, as in the
Gemini app, and the chat shows its sources and Google's search suggestions. Our own `web_search`
and `read_webpage` tools go.

**Owner's ruling (2026-11-23):** follow the Gemini app's approach; no home-made search designs.

**Spec:** [vision.md](../vision.md) (the AI completes assignments), [product.md](../product.md) §3.
Deleted after the merge.

## Facts (live spike, gemini-4-hydrogen, 2026-11-23, about US$0.025)

- `config.tools` may hold our `functionDeclarations` plus `{googleSearch: {}}` and
  `{urlContext: {}}`; mixing them **requires** `toolConfig.includeServerSideToolInvocations:
true` (else 400 「Please enable tool_config.include_server_side_tool_invocations…」).
- The model then streams server-side `toolCall` / `toolResponse` parts (search queries, a large
  `thoughtSignature`), our `functionCall` parts in the same turn when needed, and text. First
  byte about 2 s, a searched answer 4–7 s.
- Sources: `candidate.groundingMetadata` — `webSearchQueries`, `groundingChunks[].web.{uri,
title}` (redirect links, titles are domains), `groundingSupports`, and
  `searchEntryPoint.renderedContent` (Google's search-suggestion HTML, which Google's terms ask
  to show with grounded answers). Links read via URL context report
  `urlContextMetadata.urlMetadata[].{retrievedUrl, urlRetrievalStatus}`.
- Dropping the server-side parts from the history of a finished turn works (the model searches
  again if it needs to). Not yet verified: dropping them inside a run that also called our tool.
- Pi 1.6.0: no built-in support. Hooks: the extension event `before_provider_request` can
  replace the payload (`{model, contents, config}`); `provider_stream_event` sees raw chunks;
  `message_end` can replace the finished assistant message. Pi's Google provider drops
  `toolCall`/`toolResponse` parts and `groundingMetadata`.
- Gemini 3+ grounding needs a key with billing (5,000 searches a month free, then US$14 per
  1,000).

## Rulings

- **Where:** one inline Pi extension in `main/agent/` (e.g. `google-tools.ts`), registered on the
  session's resource loader: adds the two built-in tools and the flag when the provider is
  Google and the model is Gemini 3 or later; does nothing otherwise.
- **Sources:** captured from the stream per assistant message (grounding chunks, queries,
  search entry point, URL statuses), attached at `message_end` as a field on the message so they
  persist in the session file, and shown under that reply: a 「來源」 row of chips (title,
  opening the link in the browser) and Google's search suggestions rendered as given, in a
  sandboxed frame whose links open in the browser.
- **History:** Pi's replay without the server-side parts stays, unless the live check shows a run
  with our tool plus search fails; then the captured parts are replayed in the same hook.
- **No billing:** if Google refuses the built-in tools for the key, the run is retried once
  without them and search stays off for that key until the app restarts; the chat shows one
  line: 「這個金鑰沒有開通 Google 搜尋，這次先不搜尋回答」.
- **Removed:** `web_search` and `read_webpage` tools, `readPage` and its session in
  `main/browser/` (`export_pdf` stays), their labels, deps and prompt lines; the session rebuild
  on "has a Google key" if nothing else needs it.
- **Prompt:** one line: for recent or checkable facts, search, and cite sources; links the
  student pastes can be read directly.

## Review focus

1. A run that calls our app tools and searches in the same turn: no 400 on the next request.
2. A non-Google model or an old Gemini: no built-in tools sent, nothing breaks.
3. A key without billing: the student still gets an answer.
4. Reopening a conversation: sources still shown; editing a message (branch) keeps each reply's
   own sources.
5. The search-suggestion HTML cannot run script in the app or navigate the window.

---

### Task 1: Built-in tools, sources, removal

- [ ] Extension with `before_provider_request` (tests: Google Gemini 4 payload gains the tools
      and flag; other providers and models unchanged) and stream capture + `message_end` attach
      (tests with faux chunks if Pi's faux provider can emit raw events; otherwise unit-test the
      capture function on recorded chunks from the spike).
- [ ] No-billing retry as ruled (test with a faux provider error).
- [ ] `view.ts`: an assistant part `sources` from the message field; shared types; Transcript
      shows chips and the suggestions frame. Tests.
- [ ] Remove `web_search`, `read_webpage`, `readPage`; prompt line. Tests updated.
- [ ] Commit `feat: search and read links like the gemini app`.

### Task 2: Docs, live check, review

- [ ] product.md §3 and architecture.md (agent: built-in tools via the extension, sources;
      browser: only PDF).
- [ ] Live check with the owner's key (about US$0.05): a search question; 「看我這週的行程，然後
      查明天台北天氣」 (app tool + search in one run, then a follow-up); a pasted link; sources
      and suggestions visible (screenshot); reopen the conversation.
- [ ] Whole-branch review; fixes test-first; merge on the owner's word.
