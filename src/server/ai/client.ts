import { ulid } from "ulid";
import type { z } from "zod";
import type { Db } from "../db/client";
import { getApiKey } from "./api-key";
import { classifyGeminiError } from "./gemini-errors";
import { aiUsage } from "../db/schema";
import { toTaiwanDeep } from "./zh";

export type AiErrorCode =
  | "no_key"
  | "bad_key"
  | "no_credit"
  | "unavailable"
  | "bad_output"
  | "bad_image"
  | "invalid_input";

export type AiFailure = {
  ok: false;
  code: AiErrorCode;
  error: string;
  retryable: boolean;
};

export type ChatContent =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    >;

type Opts<T> = {
  db: Db;
  kind: "capture" | "split";
  system: string;
  user: ChatContent;
  schema: z.ZodType<T>;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Lets a caller enforce an overall budget; aborting it ends the call as `unavailable`. */
  signal?: AbortSignal;
};

export const FAILURES: Record<AiErrorCode, AiFailure> = {
  no_key: {
    ok: false,
    code: "no_key",
    error: "尚未設定 Gemini API 金鑰",
    retryable: false,
  },
  bad_key: {
    ok: false,
    code: "bad_key",
    error: "Gemini API 金鑰無效",
    retryable: false,
  },
  no_credit: {
    ok: false,
    code: "no_credit",
    error: "Gemini API 額度已用完，請到 Google AI Studio 確認帳單",
    retryable: false,
  },
  bad_image: {
    ok: false,
    code: "bad_image",
    error: "圖片無法讀取，請換一張截圖",
    retryable: false,
  },
  invalid_input: {
    ok: false,
    code: "invalid_input",
    error: "輸入無效",
    retryable: false,
  },
  unavailable: {
    ok: false,
    code: "unavailable",
    error: "AI 暫時無法回應，請稍後再試",
    retryable: true,
  },
  bad_output: {
    ok: false,
    code: "bad_output",
    error: "AI 回應格式有誤",
    retryable: true,
  },
};

/** The model for 丟給 AI and 拆成步驟 (ADR 0001). A pinned id, never a `-latest` alias. */
export const AI_MODEL = "gemini-4-hydrogen";
export const REASONING_EFFORT = "low";
/** Gemini's OpenAI-compatible endpoint; `GEMINI_BASE_URL` overrides it in tests and e2e. */
export const GEMINI_BASE =
  "https://generativelanguage.googleapis.com/v1beta/openai";

/** Overall budget for one capture or split, retries included. */
export const AI_BUDGET_MS = 45_000;
const ATTEMPT_TIMEOUT_MS = 30_000;
const BACKOFF_MS = [1000, 3000];

export function hasApiKey(env: NodeJS.ProcessEnv = process.env): boolean {
  return getApiKey(env) !== "";
}

type Usage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
};

type Transport =
  | { kind: "ok"; content: string; usage: Usage | undefined }
  | {
      kind: "fail";
      code: AiErrorCode;
      retry: boolean;
      /** Overrides the code's default `retryable` for the caller. */
      retryable?: boolean;
      /** Google's suggested wait before the next attempt. */
      retryAfterMs?: number;
    };

/** Google's error message from a compatible-endpoint error body, or the raw text. */
function errorMessage(text: string): string {
  try {
    const j = JSON.parse(text) as unknown;
    const e = (Array.isArray(j) ? j[0] : j) as {
      error?: { message?: unknown };
    } | null;
    if (typeof e?.error?.message === "string") return e.error.message;
  } catch {
    // Not JSON; fall through to the raw text.
  }
  return text;
}

export async function callJson<T>(
  opts: Opts<T>,
): Promise<{ ok: true; data: T } | AiFailure> {
  const env = opts.env ?? process.env;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? (() => performance.now());
  const started = now();
  const hasImage =
    Array.isArray(opts.user) && opts.user.some((p) => p.type === "image_url");

  let fetches = 0;
  const totals = { prompt: 0, hit: 0, out: 0, seen: false };

  const finish = <R extends { ok: true; data: T } | AiFailure>(r: R): R => {
    try {
      opts.db
        .insert(aiUsage)
        .values({
          id: ulid(),
          kind: opts.kind,
          promptTokens: totals.seen ? totals.prompt : null,
          cacheHitTokens: totals.seen ? totals.hit : null,
          outputTokens: totals.seen ? totals.out : null,
          latencyMs: Math.round(now() - started),
          attempts: fetches,
          error: r.ok ? null : r.code,
          createdAt: new Date().toISOString(),
        })
        .run();
    } catch (e) {
      // Usage bookkeeping must never turn a finished AI call into a failure.
      // The row holds no key or content, so logging the error is safe.
      console.error("ai_usage insert failed", e);
    }
    return r;
  };

  const key = getApiKey(env);
  if (!key) return finish(FAILURES.no_key);
  const base = env.GEMINI_BASE_URL || GEMINI_BASE;

  const messages: Array<{ role: string; content: ChatContent }> = [
    { role: "system", content: opts.system },
    { role: "user", content: opts.user },
  ];

  async function attemptOnce(): Promise<Transport> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ATTEMPT_TIMEOUT_MS);
    const onOuter = () => ctl.abort();
    opts.signal?.addEventListener("abort", onOuter, { once: true });
    try {
      fetches++;
      const res = await fetchImpl(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: AI_MODEL,
          messages,
          response_format: { type: "json_object" },
          reasoning_effort: REASONING_EFFORT,
        }),
        signal: ctl.signal,
      });
      if (!res.ok) {
        // Gemini's status alone is ambiguous (a bad key is 400), so read the body.
        const text = (await res.text().catch(() => "")).slice(0, 4096);
        // Status and Google's message only: never headers, which hold the key.
        console.error(
          "ai call failed",
          res.status,
          errorMessage(text).slice(0, 200),
        );
        return {
          kind: "fail",
          ...classifyGeminiError(res.status, text, hasImage),
        };
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: Usage;
      };
      return {
        kind: "ok",
        content: json.choices?.[0]?.message?.content ?? "",
        usage: json.usage,
      };
    } catch {
      return { kind: "fail", code: "unavailable", retry: true };
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onOuter);
    }
  }

  /** Sleeps, but wakes early when the caller's budget runs out. */
  function pause(ms: number): Promise<void> {
    const outer = opts.signal;
    if (!outer) return sleep(ms);
    return new Promise<void>((resolve) => {
      const done = () => {
        outer.removeEventListener("abort", done);
        resolve();
      };
      outer.addEventListener("abort", done, { once: true });
      void sleep(ms).then(done);
    });
  }

  /**
   * One request with up to 2 network retries. Only 429 (not a used-up quota), 5xx,
   * timeouts and network errors retry, after Google's suggested delay when it gives one.
   */
  async function request(): Promise<Transport> {
    for (let n = 0; ; n++) {
      if (opts.signal?.aborted)
        return { kind: "fail", code: "unavailable", retry: false };
      const t = await attemptOnce();
      if (t.kind === "ok") return t;
      if (!t.retry || n >= BACKOFF_MS.length || opts.signal?.aborted) return t;
      await pause(Math.max(BACKOFF_MS[n] ?? 3000, t.retryAfterMs ?? 0));
    }
  }

  for (let v = 0; v < 2; v++) {
    const t = await request();
    if (t.kind === "fail")
      return finish(
        t.retryable === false
          ? { ...FAILURES[t.code], retryable: false }
          : FAILURES[t.code],
      );
    if (t.usage) {
      totals.seen = true;
      totals.prompt += t.usage.prompt_tokens ?? 0;
      totals.hit += t.usage.prompt_tokens_details?.cached_tokens ?? 0;
      totals.out += t.usage.completion_tokens ?? 0;
    }
    const issues: string[] = [];
    if (t.content.trim() === "") {
      issues.push("輸出為空");
    } else {
      let parsed: unknown;
      let ok = true;
      try {
        parsed = JSON.parse(t.content);
      } catch {
        ok = false;
        issues.push("不是有效的 JSON");
      }
      if (ok) {
        const r = opts.schema.safeParse(toTaiwanDeep(parsed));
        if (r.success) return finish({ ok: true, data: r.data });
        for (const i of r.error.issues)
          issues.push(`${i.path.join(".") || "root"}: ${i.message}`);
      }
    }
    if (v === 0) {
      messages.push(
        { role: "assistant", content: t.content },
        {
          role: "user",
          content: `輸出有誤：${issues.join("；")}。請修正後重新輸出 JSON。`,
        },
      );
    }
  }
  return finish(FAILURES.bad_output);
}
