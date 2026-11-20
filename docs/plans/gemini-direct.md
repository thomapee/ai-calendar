# Gemini direct calls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 丟給 AI and 拆成步驟 call `gemini-4-hydrogen` instead of DeepSeek. The key is the
student's Gemini API key, and errors tell the student the right thing.

**Architecture:** Keep the thin fetch client and its retry, validation and usage logic. Point it
at Gemini's OpenAI-compatible endpoint, and add one body-reading error classifier. DeepSeek is
removed from this path, with no provider switch. The agent's `/llm` proxy is untouched here;
plan `gemini-agent.md` replaces it.

**Tech Stack:** TypeScript, Vitest, Playwright, Electron safeStorage. No new dependencies.

**Spec:** `docs/adr/0001-google-gemini-runtime.md` (decisions 1, 2, 6), `docs/product.md`
(丟給 AI, 拆成步驟, success criteria 1–2), `docs/glossary.md`.

## Global Constraints

- Branch `feat/gemini` (shared with `gemini-agent.md`). Nothing merges to `main` until both plans
  are done, because after Task 4 the stored key is a Gemini key and the dsh agent stops working.
- Model id `gemini-4-hydrogen`, exactly; never a `-latest` alias. `reasoning_effort: "low"`.
- Endpoint `https://generativelanguage.googleapis.com/v1beta/openai` + `/chat/completions`;
  `GEMINI_BASE_URL` overrides it (tests, e2e). Key env fallback `GEMINI_API_KEY`.
- The key never appears in logs, errors or test snapshots. Log status and Google's error message
  only.
- Student copy, exactly:
  - no key: `尚未設定 Gemini API 金鑰`
  - bad key: `Gemini API 金鑰無效`
  - no credit: `Gemini API 額度已用完，請到 Google AI Studio 確認帳單`
  - key label: `Gemini API 金鑰`
  - key hint: `到 Google AI Studio 建立金鑰`
  - Other `FAILURES` copy is unchanged.
- Latency targets (product criterion 2): median ≤ 4 s for text and ≤ 8 s for screenshots.

## Review Focus

1. A wrong key sent with a screenshot shows `Gemini API 金鑰無效`, not `圖片無法讀取` (Task 3).
2. A used-up daily quota or prepaid balance fails at once with the 額度 message, with no retries
   (Task 3).
3. A 503 storm ends within `AI_BUDGET_MS` with `AI 暫時無法回應，請稍後再試` (Task 3).
4. A per-minute 429 waits Google's suggested delay (capped at 10 s) instead of 1 s (Task 3).
5. An upgraded install with an old `deepseek-key.bin` shows 尚未設定 and the old file is
   removed (Task 4).

---

### Task 1: Live probe of Hydrogen on the compatible endpoint

**Files:**

- Create: `.superpowers/gemini-direct/probe.mjs` (ignored, deleted when the plan merges)

- [ ] **Step 1:** Write a probe that POSTs to the endpoint with `model: "gemini-4-hydrogen"`,
      `reasoning_effort: "low"`, `response_format: {type: "json_object"}`, and a user message with
      one `image_url` part (`eval/capture/shot-01.png`, base64). Print status, latency,
      `usage` and the first 200 characters of `choices[0].message.content`. Never print the key.
- [ ] **Step 2:** Run `node --env-file=.env.local .superpowers/gemini-direct/probe.mjs`.
      Expected: 200, content parses as JSON, and `usage` has `prompt_tokens`,
      `completion_tokens` and `prompt_tokens_details.cached_tokens`. If `reasoning_effort: "low"`
      is rejected, try `"minimal"`, then omit it. Record which one works and use it as
      `REASONING_EFFORT` in Task 2.

### Task 2: Request shape (rename the client, switch to Gemini)

**Files:**

- Move: `src/server/ai/deepseek.ts` → `src/server/ai/client.ts`, and `deepseek.test.ts` →
  `client.test.ts`
- Modify the importers: `capture.ts:10`, `capture-drafts.ts:36`, `split.ts:6`, `outcome.ts:2`,
  `capture.test.ts:4`, `capture.eval.ts:18`, `smoke.eval.ts:6`,
  `src/server/http/same-origin.ts:1`, `src/components/planner/ai-client.ts:2`
- Modify: `src/server/ai/api-key.ts`, `api-key.test.ts`

**Interfaces:**

- Produces: `client.ts` exports, unchanged in signature: `callJson`, `hasApiKey`, `FAILURES`,
  `AI_BUDGET_MS`, `AiFailure`, `AiErrorCode`, `ChatContent`. New exports
  `AI_MODEL = "gemini-4-hydrogen"` and `GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai"`.

- [ ] **Step 1:** Move the files with `git mv`, update the imports and run `pnpm typecheck`.
      Expected: pass.
- [ ] **Step 2: Write the failing tests in `client.test.ts`.** Replace the DeepSeek
      expectations:
  - `posts to Gemini's OpenAI-compatible endpoint`: the URL is
    `${GEMINI_BASE}/chat/completions`; `body.model === "gemini-4-hydrogen"`;
    `body.reasoning_effort === REASONING_EFFORT`;
    `body.response_format` deep-equals `{type: "json_object"}`; `"thinking" in body` is false;
    the `Authorization` header is `Bearer ${KEY}`.
  - `honours GEMINI_BASE_URL` (was `honours DEEPSEEK_BASE_URL`).
  - `records cached prompt tokens from prompt_tokens_details`: usage
    `{prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: {cached_tokens: 40}}`
    gives an `ai_usage` row with `cacheHitTokens 40`.
  - The `no_key` case expects `尚未設定 Gemini API 金鑰`.
  - In `api-key.test.ts`, `GEMINI_API_KEY` is the env fallback and `DEEPSEEK_API_KEY` is
    ignored.
- [ ] **Step 3:** Run `pnpm exec vitest run src/server/ai/client.test.ts src/server/ai/api-key.test.ts`.
      Expected: these cases fail.
- [ ] **Step 4: Implement.**
  - `client.ts`: base `env.GEMINI_BASE_URL || GEMINI_BASE`; body
    `{model: AI_MODEL, messages, response_format, reasoning_effort: REASONING_EFFORT}`;
    `Usage` reads `prompt_tokens_details?.cached_tokens` into `totals.hit` (drop
    `prompt_cache_hit_tokens`); `ATTEMPT_TIMEOUT_MS = 30_000`; `no_key` and `bad_key` copy per
    the Global Constraints.
  - `api-key.ts`: fall back to `env.GEMINI_API_KEY`, and update its doc comment.
- [ ] **Step 5:** Run the two test files, then `pnpm test`. Expected: pass, except the UI tests
      that still assert DeepSeek copy; those move in Task 4. List them.
- [ ] **Step 6:** Commit `feat: send ai calls to gemini 4 hydrogen`.

### Task 3: Error classification from the response body

**Files:**

- Create: `src/server/ai/gemini-errors.ts`, `src/server/ai/gemini-errors.test.ts`
- Modify: `src/server/ai/client.ts` (the `!res.ok` branch and `request()`), `client.test.ts`

**Interfaces:**

- Produces: `classifyGeminiError(status: number, body: string, hasImage: boolean): { code: AiErrorCode; retry: boolean; retryable?: boolean; retryAfterMs?: number }`

- [ ] **Step 1: Write the table test `classifies Gemini errors`** in `gemini-errors.test.ts`,
      using the spike's real bodies (each a JSON array `[{"error":{code,message,status}}]`):

  | status     | message contains                                                                                                 | hasImage | → code        | retry                     | retryAfterMs |
  | ---------- | ---------------------------------------------------------------------------------------------------------------- | -------- | ------------- | ------------------------- | ------------ |
  | 400        | `API key not valid. Please pass a valid API key.`                                                                | true     | `bad_key`     | false                     | —            |
  | 400        | same                                                                                                             | false    | `bad_key`     | false                     | —            |
  | 401 or 403 | anything                                                                                                         | —        | `bad_key`     | false                     | —            |
  | 429        | `Quota exceeded for metric: …generate_content_free_tier_requests, limit: 20 … per day … Please retry in 50950s.` | —        | `no_credit`   | false                     | —            |
  | 429        | `Your prepayment credits are depleted.`                                                                          | —        | `no_credit`   | false                     | —            |
  | 429        | `Quota exceeded for metric: …free_tier_input_token_count, limit: 0, model: gemini-4-neon`                        | —        | `no_credit`   | false                     | —            |
  | 429        | `… per minute … Please retry in 11.95s.`                                                                         | —        | `unavailable` | true                      | 10000        |
  | 429        | `… Please retry in 2.5s.`                                                                                        | —        | `unavailable` | true                      | 2500         |
  | 400        | `Unable to process input image.`                                                                                 | true     | `bad_image`   | false                     | —            |
  | 400        | `Failed to base64-decode`                                                                                        | true     | `bad_image`   | false                     | —            |
  | 400        | `Unable to process input image.`                                                                                 | false    | `unavailable` | false, `retryable: false` | —            |
  | 400        | `thinking level is not supported`                                                                                | false    | `unavailable` | false, `retryable: false` | —            |
  | 503        | `The model is overloaded.`                                                                                       | —        | `unavailable` | true                      | —            |
  | 500        | —                                                                                                                | —        | `unavailable` | true                      | —            |
  | 404        | —                                                                                                                | —        | `unavailable` | false, `retryable: false` | —            |

  A body that is not JSON (`"<html>"`) still classifies by status.

- [ ] **Step 2: Write the client tests in `client.test.ts`:**
  - `a wrong key with a screenshot is bad_key, not bad_image`: a 400 API-key body with an
    image message gives `Gemini API 金鑰無效` after 1 fetch.
  - `a used-up daily quota is not retried`: 1 fetch, code `no_credit`, `retryable` false, copy
    `Gemini API 額度已用完，請到 Google AI Studio 確認帳單`.
  - `a per-minute 429 waits the suggested delay`: the fake `sleep` receives `10000` for
    `retry in 11.95s`.
  - `a 503 storm ends within the budget`: with a fake clock and abort signal, the result is
    `unavailable` and the elapsed fake time is ≤ `AI_BUDGET_MS`.
- [ ] **Step 3:** Run both test files. Expected: fail.
- [ ] **Step 4: Implement `classifyGeminiError`.**
  - Match on the raw body text, so either JSON shape works. API key: `/API key not valid|API_KEY_INVALID/i`.
  - Daily quota, credits or no paid tier: `/per day|PerDay|prepayment credits are depleted|limit: 0/i`.
  - Retry hint: `/retry in ([\d.]+)s/i`, converted to ms and capped at 10 000.
  - Image: `/image|base64/i`, only when `hasImage`.
  - In `client.ts`, read up to 4 KB with `res.text()` instead of `res.body?.cancel()`. Log
    `ai call failed <status> <first 200 chars of message>`. In `request()`, sleep
    `max(BACKOFF_MS[n], retryAfterMs ?? 0)`, and stop when the outer signal aborts.
  - `no_credit` copy per the Global Constraints.
- [ ] **Step 5:** Run `pnpm exec vitest run src/server/ai`. Expected: pass.
- [ ] **Step 6:** Commit `fix: map gemini errors by reading the response body`.

### Task 4: Key storage and settings copy

**Files:**

- Modify: `desktop/src/key-store.ts`, `key-store.test.ts`, `desktop/server-entry.cjs:2`,
  `desktop/src/server-env.ts:15`, `server-env.test.ts`
- Modify: `src/components/settings/api-key-form.tsx`, `api-key-form.test.tsx`
- Modify the copy-asserting tests (from Task 2 step 5's list): `capture-box.test.tsx`,
  `timetable-import.test.tsx`, `split-draft.test.tsx`, `ai-client.test.ts`,
  `src/app/api/capture/route.test.ts`, `src/app/api/items/[id]/split/route.test.ts`,
  `capture-drafts.test.ts`, `split.test.ts` (`DEEPSEEK_API_KEY` → `GEMINI_API_KEY`)

- [ ] **Step 1: Write the failing tests:**
  - `key-store.test.ts`:
    - `stores the key in gemini-key.bin`
    - `load removes a leftover deepseek-key.bin and reports no key`: with only
      `deepseek-key.bin` present, `load()` returns null and the file is gone.
  - `api-key-form.test.tsx`:
    - `saving checks the key`: the save action makes one 1-token `gemini-4-neon` call and the
      form shows `已設定`, `Gemini API 金鑰無效`, or `這把金鑰沒有付費額度，AI 代理無法使用` (Neon
      has no free tier).
    - `設定 shows this month's AI spend`: with `ai_usage` rows, the line reads
      `本月 AI 用量約 NT$12` (rounded to whole NT$), priced per kind: capture and split at the
      Hydrogen price, agent at the Neon price, US$1 = NT$32 fixed (`src/lib/ai-cost.ts`,
      `estimateMonthNtd(rows, now)`). No budget or cap.
    - `findByLabelText("Gemini API 金鑰")`
    - the hint `到 Google AI Studio 建立金鑰` links to `https://aistudio.google.com/apikey`.
  - `server-env.test.ts`: `GEMINI_API_KEY` and `GEMINI_BASE_URL` in the base env do not reach
    the server env.
- [ ] **Step 2:** Run those three files. Expected: fail.
- [ ] **Step 3: Implement.**
  - `keyFile` → `gemini-key.bin`.
  - `load()` deletes `deepseek-key.bin` if it exists, best effort and silent apart from one
    log line.
  - The form label and hint use the exact copy; the link opens externally, the way existing
    external links in the app do.
  - Update the comments.
  - Update the copy-asserting tests to the new strings.
- [ ] **Step 4:** Run `pnpm test`. Expected: pass.
- [ ] **Step 5:** Commit `feat: store a gemini key and label it in settings`.

### Task 5: E2E mock, evals and the env example

**Files:**

- Move: `e2e/mock-deepseek.ts` → `e2e/mock-gemini.ts` (`startMockGemini`, log prefix
  `[mock-gemini]`); usage becomes
  `{prompt_tokens: 10, completion_tokens: 10, prompt_tokens_details: {cached_tokens: 0}}`
- Modify: `e2e/global-setup.ts`, `e2e/capture.spec.ts:4`, and in `playwright.config.ts:38-39`,
  `GEMINI_API_KEY: "e2e-fake-key"` and `GEMINI_BASE_URL: "http://127.0.0.1:3199"`
- Modify: `src/server/ai/smoke.eval.ts` (`describe("gemini smoke (live)")`; message
  `GEMINI_API_KEY is missing`), `capture.eval.ts:191`
- Modify: `.env.example`: drop `DEEPSEEK_API_KEY`; `GEMINI_API_KEY` is the key for `pnpm dev`
  and `pnpm eval` (write the file with a shell heredoc; Read on `.env*` is denied)

- [ ] **Step 1:** Make the changes and run `pnpm test:e2e`. Expected: 16 passed.
- [ ] **Step 2:** Commit `test: point e2e and evals at a gemini mock and key`.

### Task 6: Live acceptance and docs

**Files:**

- Modify: `docs/architecture.md` (AI section: model, endpoint, error mapping, timeout),
  `eval/README.md` (DeepSeek → Gemini; keep the DeepSeek baseline numbers as the reference
  row)

- [ ] **Step 1:** Run `pnpm eval` once, on the owner's paid key (about US$0.30; this plan's share of the owner's
      US$5 cap for all live tests is US$0.50). Record real-set
      field accuracy and no-edit rate (gates ≥ 85% and ≥ 70%), synthetic numbers, median and p90
      latency for text and images, Simplified characters before OpenCC, and the spend.
- [ ] **Step 2: Decision rule (ADR 0001).**
  - If the median latency misses 4 s for text or 8 s for screenshots, set `AI_MODEL` to
    `gemini-3.5-flash-lite` with `REASONING_EFFORT = "minimal"`.
  - Re-run step 1, and add one line to ADR 0001 with the numbers.
  - If a quality gate fails on both models, stop and report to the owner.
- [ ] **Step 3:** Update the docs with the measured numbers, delete `.superpowers/gemini-direct/`
      and the branch `spike/gemini-direct`.
- [ ] **Step 4:** Run `pnpm check`. Expected: pass.
- [ ] **Step 5:** Commit `docs: record gemini direct-call results`.
