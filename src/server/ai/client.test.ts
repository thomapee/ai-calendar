// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { openDb, type Db } from "../db/client";
import { aiUsage } from "../db/schema";
import {
  AI_BUDGET_MS,
  AI_MODEL,
  callJson,
  GEMINI_BASE,
  hasApiKey,
  REASONING_EFFORT,
} from "./client";

const KEY = "sk-test-secret-key-123";
const asEnv = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
const env = asEnv({ GEMINI_API_KEY: KEY });
const schema = z.object({ ok: z.boolean() });

function reply(content: string | null) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 10,
        prompt_tokens_details: { cached_tokens: 40 },
      },
    }),
    { status: 200 },
  );
}
const status = (code: number) => new Response("nope", { status: code });
/** A Gemini error response, in the compatible endpoint's array shape. */
const gemini = (code: number, message: string) =>
  new Response(JSON.stringify([{ error: { code, message, status: "X" } }]), {
    status: code,
  });
const IMAGE_USER = [
  {
    type: "image_url" as const,
    image_url: { url: "data:image/png;base64,AA" },
  },
];

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(responses: Array<Response | (() => Promise<Response>)>) {
  const queue = [...responses];
  const fetchImpl = vi.fn<typeof fetch>(async () => {
    const next = queue.shift();
    if (!next) throw new Error("no more responses");
    return typeof next === "function" ? next() : next;
  });
  const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
  return { fetchImpl, sleep };
}
type Sent = {
  model: string;
  reasoning_effort: unknown;
  response_format: unknown;
  messages: Array<{
    role: string;
    content: string | Array<{ image_url?: { url: string } }>;
  }>;
};
const bodyOf = (
  fetchImpl: ReturnType<typeof setup>["fetchImpl"],
  i: number,
): Sent => JSON.parse(fetchImpl.mock.calls[i]?.[1]?.body as string) as Sent;
const rows = () => db.select().from(aiUsage).all();

describe("hasApiKey", () => {
  it("is true only for a non-blank key", () => {
    expect(hasApiKey(env)).toBe(true);
    expect(hasApiKey(asEnv({}))).toBe(false);
    expect(hasApiKey(asEnv({ GEMINI_API_KEY: "  " }))).toBe(false);
  });
});

describe("callJson wire shape", () => {
  it("posts to Gemini's OpenAI-compatible endpoint", async () => {
    const { fetchImpl, sleep } = setup([reply('{"ok":true}')]);
    const dataUrl = "data:image/png;base64,AAAA";
    const r = await callJson({
      db,
      kind: "capture",
      system: "  系統提示 \n",
      user: [
        { type: "text", text: "請擷取" },
        { type: "image_url", image_url: { url: dataUrl } },
      ],
      schema,
      env,
      fetchImpl,
      sleep,
    });
    expect(r).toEqual({ ok: true, data: { ok: true } });
    const url = fetchImpl.mock.calls[0]?.[0];
    const init = fetchImpl.mock.calls[0]?.[1] as unknown as {
      headers: Record<string, string>;
    };
    expect(url).toBe(`${GEMINI_BASE}/chat/completions`);
    expect(GEMINI_BASE).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai",
    );
    const headers = init.headers;
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(headers["Content-Type"]).toBe("application/json");
    const body = bodyOf(fetchImpl, 0);
    expect(AI_MODEL).toBe("gemini-4-hydrogen");
    expect(body.model).toBe("gemini-4-hydrogen");
    expect(body.reasoning_effort).toBe(REASONING_EFFORT);
    expect("thinking" in body).toBe(false);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[0]).toEqual({
      role: "system",
      content: "  系統提示 \n",
    });
    const parts = body.messages[1]?.content as Array<{
      image_url?: { url: string };
    }>;
    expect(parts[1]?.image_url?.url).toBe(dataUrl);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      kind: "capture",
      promptTokens: 100,
      cacheHitTokens: 40,
      outputTokens: 10,
      attempts: 1,
      error: null,
    });
    expect(JSON.stringify(rows())).not.toContain(KEY);
  });

  it("honours GEMINI_BASE_URL", async () => {
    const { fetchImpl, sleep } = setup([reply('{"ok":true}')]);
    await callJson({
      db,
      kind: "split",
      system: "s",
      user: "u",
      schema,
      fetchImpl,
      sleep,
      env: asEnv({ ...env, GEMINI_BASE_URL: "http://localhost:9" }),
    });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "http://localhost:9/chat/completions",
    );
  });

  it("records cached prompt tokens from prompt_tokens_details", async () => {
    const { fetchImpl, sleep } = setup([
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"ok":true}' } }],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 20,
            prompt_tokens_details: { cached_tokens: 40 },
          },
        }),
        { status: 200 },
      ),
    ]);
    await callJson({
      db,
      kind: "split",
      system: "s",
      user: "u",
      schema,
      env,
      fetchImpl,
      sleep,
    });
    expect(rows()[0]).toMatchObject({
      promptTokens: 100,
      cacheHitTokens: 40,
      outputTokens: 20,
    });
  });

  it("converts Simplified output before the schema parse", async () => {
    const { fetchImpl, sleep } = setup([reply('{"title":"老师"}')]);
    const r = await callJson({
      db,
      kind: "capture",
      system: "s",
      user: "u",
      schema: z.object({ title: z.literal("老師") }),
      env,
      fetchImpl,
      sleep,
    });
    expect(r).toEqual({ ok: true, data: { title: "老師" } });
  });
});

describe("callJson validation retry", () => {
  const run = (r: ReturnType<typeof setup>) =>
    callJson({
      db,
      kind: "capture",
      system: "s",
      user: "u",
      schema,
      env,
      fetchImpl: r.fetchImpl,
      sleep: r.sleep,
    });

  it("retries blank output once with the correction message", async () => {
    const s = setup([reply("  "), reply('{"ok":true}')]);
    const r = await run(s);
    expect(r.ok).toBe(true);
    expect(s.fetchImpl).toHaveBeenCalledTimes(2);
    const msgs = bodyOf(s.fetchImpl, 1).messages;
    expect(msgs).toHaveLength(4);
    expect(msgs[2]).toEqual({ role: "assistant", content: "  " });
    expect(msgs[3]?.role).toBe("user");
    expect(msgs[3]?.content).toMatch(/^輸出有誤：.+。請修正後重新輸出 JSON。$/);
    expect(rows()[0]?.attempts).toBe(2);
  });

  it("includes the raw invalid output in the retry", async () => {
    const s = setup([reply('{"ok":"yes"}'), reply('{"ok":true}')]);
    const r = await run(s);
    expect(r.ok).toBe(true);
    expect(bodyOf(s.fetchImpl, 1).messages[2]).toEqual({
      role: "assistant",
      content: '{"ok":"yes"}',
    });
  });

  it("gives bad_output after invalid output twice", async () => {
    const s = setup([reply("not json"), reply('{"ok":1}')]);
    const r = await run(s);
    expect(r).toEqual({
      ok: false,
      code: "bad_output",
      error: "AI 回應格式有誤",
      retryable: true,
    });
    expect(s.fetchImpl).toHaveBeenCalledTimes(2);
    expect(rows()[0]).toMatchObject({ error: "bad_output", attempts: 2 });
  });
});

describe("callJson network retries", () => {
  const run = (r: ReturnType<typeof setup>) =>
    callJson({
      db,
      kind: "capture",
      system: "s",
      user: "u",
      schema,
      env,
      fetchImpl: r.fetchImpl,
      sleep: r.sleep,
    });

  it("retries 503 twice with 1000 and 3000 ms backoff", async () => {
    const s = setup([status(503), status(503), reply('{"ok":true}')]);
    const r = await run(s);
    expect(r.ok).toBe(true);
    expect(s.fetchImpl).toHaveBeenCalledTimes(3);
    expect(s.sleep.mock.calls.map((c) => c[0])).toEqual([1000, 3000]);
    expect(rows()[0]?.attempts).toBe(3);
  });

  it("gives unavailable after three 503s", async () => {
    const s = setup([status(503), status(503), status(503)]);
    const r = await run(s);
    expect(r).toEqual({
      ok: false,
      code: "unavailable",
      error: "AI 暫時無法回應，請稍後再試",
      retryable: true,
    });
    expect(s.fetchImpl).toHaveBeenCalledTimes(3);
    expect(rows()[0]).toMatchObject({ error: "unavailable", attempts: 3 });
  });

  it("retries 429 and thrown network errors", async () => {
    const s = setup([
      status(429),
      () => Promise.reject(new TypeError("fetch failed")),
      reply('{"ok":true}'),
    ]);
    const r = await run(s);
    expect(r.ok).toBe(true);
    expect(s.fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("keeps the validation retry independent of network retries", async () => {
    const s = setup([
      status(503),
      reply("x"),
      status(503),
      reply('{"ok":true}'),
    ]);
    const r = await run(s);
    expect(r.ok).toBe(true);
    expect(s.fetchImpl).toHaveBeenCalledTimes(4);
  });
});

describe("callJson error codes", () => {
  const run = (r: ReturnType<typeof setup>, e = env) =>
    callJson({
      db,
      kind: "capture",
      system: "s",
      user: "u",
      schema,
      env: e,
      fetchImpl: r.fetchImpl,
      sleep: r.sleep,
    });

  it.each([
    ["401", () => status(401)],
    [
      "403 API key not valid",
      () => gemini(403, "API key not valid. Please pass a valid API key."),
    ],
  ])("maps %s to bad_key without retrying", async (_name, response) => {
    const s = setup([response()]);
    const r = await run(s);
    expect(r).toEqual({
      ok: false,
      code: "bad_key",
      error: "Gemini API 金鑰無效",
      retryable: false,
    });
    expect(s.fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(rows())).not.toContain(KEY);
  });

  it("maps 400 with an image to bad_image", async () => {
    const s = setup([gemini(400, "Unable to process input image.")]);
    const r = await callJson({
      db,
      kind: "capture",
      system: "s",
      schema,
      env,
      fetchImpl: s.fetchImpl,
      sleep: s.sleep,
      user: [
        { type: "image_url", image_url: { url: "data:image/png;base64,AA" } },
      ],
    });
    expect(r).toEqual({
      ok: false,
      code: "bad_image",
      error: "圖片無法讀取，請換一張截圖",
      retryable: false,
    });
    expect(s.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("maps 400 without an image to non-retryable unavailable", async () => {
    const s = setup([status(400)]);
    const r = await run(s);
    expect(r).toEqual({
      ok: false,
      code: "unavailable",
      error: "AI 暫時無法回應，請稍後再試",
      retryable: false,
    });
    expect(s.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("maps a 403 that is not about the key to non-retryable unavailable", async () => {
    const s = setup([gemini(403, "User location is not supported.")]);
    const r = await run(s);
    expect(r).toMatchObject({
      ok: false,
      code: "unavailable",
      retryable: false,
    });
    expect(s.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("maps 404 to non-retryable unavailable", async () => {
    const s = setup([status(404)]);
    const r = await run(s);
    expect(r).toMatchObject({
      ok: false,
      code: "unavailable",
      retryable: false,
    });
    expect(s.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("maps 402 to no_credit without retrying", async () => {
    const s = setup([status(402)]);
    const r = await run(s);
    expect(r).toEqual({
      ok: false,
      code: "no_credit",
      error: "Gemini API 額度已用完，請到 Google AI Studio 確認帳單",
      retryable: false,
    });
    expect(s.fetchImpl).toHaveBeenCalledTimes(1);
    expect(rows()[0]?.error).toBe("no_credit");
  });

  it("a wrong key with a screenshot is bad_key, not bad_image", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = setup([
      gemini(400, "API key not valid. Please pass a valid API key."),
    ]);
    const r = await callJson({
      db,
      kind: "capture",
      system: "s",
      schema,
      env,
      fetchImpl: s.fetchImpl,
      sleep: s.sleep,
      user: IMAGE_USER,
    });
    expect(r).toEqual({
      ok: false,
      code: "bad_key",
      error: "Gemini API 金鑰無效",
      retryable: false,
    });
    expect(s.fetchImpl).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      "ai call failed",
      400,
      "API key not valid. Please pass a valid API key.",
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
    log.mockRestore();
  });

  it("a used-up daily quota is not retried", async () => {
    const s = setup([
      gemini(
        429,
        "Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, model: gemini-4-hydrogen. Quota per day. Please retry in 50950s.",
      ),
    ]);
    const r = await run(s);
    expect(r).toEqual({
      ok: false,
      code: "no_credit",
      error: "Gemini API 額度已用完，請到 Google AI Studio 確認帳單",
      retryable: false,
    });
    expect(s.fetchImpl).toHaveBeenCalledTimes(1);
    expect(s.sleep).not.toHaveBeenCalled();
  });

  it("a per-minute 429 waits the suggested delay", async () => {
    const s = setup([
      gemini(429, "Quota exceeded, per minute. Please retry in 11.95s."),
      reply('{"ok":true}'),
    ]);
    const r = await run(s);
    expect(r.ok).toBe(true);
    expect(s.sleep.mock.calls.map((c) => c[0])).toEqual([10_000]);
  });

  it("a 503 storm ends within the budget", async () => {
    vi.useFakeTimers();
    const started = Date.now();
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), AI_BUDGET_MS);
    // Slow overloaded replies, then a long retry hint that would run past the budget.
    const after =
      (ms: number, res: () => Response) =>
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const t = setTimeout(() => resolve(res()), ms);
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(t);
            reject(new DOMException("aborted", "AbortError"));
          });
        });
    const replies = [
      after(25_000, () => gemini(503, "The model is overloaded.")),
      after(15_000, () => gemini(429, "Please retry in 9.5s.")),
      after(15_000, () => gemini(503, "The model is overloaded.")),
    ];
    const fetchImpl = vi.fn<typeof fetch>((url, init) =>
      (replies.shift() ?? after(15_000, () => status(503)))(url, init),
    );
    const p = callJson({
      db,
      kind: "capture",
      system: "s",
      user: "u",
      schema,
      env,
      fetchImpl,
      signal: ctl.signal,
    });
    let settledAt = -1;
    void p.then(() => (settledAt = Date.now() - started));
    await vi.advanceTimersByTimeAsync(120_000);
    const r = await p;
    expect(r).toMatchObject({ ok: false, code: "unavailable" });
    expect(settledAt).toBeGreaterThan(0);
    expect(settledAt).toBeLessThanOrEqual(AI_BUDGET_MS);
  });

  it("still returns the AI result and logs when the usage insert fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = setup([reply('{"ok":true}')]);
    const brokenDb = {
      insert: () => {
        throw new Error("disk full");
      },
    } as unknown as Db;
    const r = await callJson({
      db: brokenDb,
      kind: "capture",
      system: "s",
      user: "u",
      schema,
      env,
      fetchImpl: s.fetchImpl,
      sleep: s.sleep,
    });
    expect(r).toEqual({ ok: true, data: { ok: true } });
    expect(log).toHaveBeenCalledWith(
      "ai_usage insert failed",
      expect.any(Error),
    );
    log.mockRestore();
  });

  it("gives no_key without fetching and records the code", async () => {
    const s = setup([]);
    const r = await run(s, asEnv({}));
    expect(r).toEqual({
      ok: false,
      code: "no_key",
      error: "尚未設定 Gemini API 金鑰",
      retryable: false,
    });
    expect(s.fetchImpl).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ error: "no_key", attempts: 0 });
  });
});

describe("callJson timeouts and abort", () => {
  const hang = (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((_res, rej) => {
      init?.signal?.addEventListener("abort", () =>
        rej(new DOMException("aborted", "AbortError")),
      );
    });

  it("aborts an attempt at 30 s", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(hang);
    const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
    const p = callJson({
      db,
      kind: "capture",
      system: "s",
      user: "u",
      schema,
      env,
      fetchImpl,
      sleep,
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(sleep).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(sleep).toHaveBeenCalledWith(1000);
    await vi.advanceTimersByTimeAsync(60_000);
    const r = await p;
    expect(r).toMatchObject({ ok: false, code: "unavailable" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("maps an aborted outer signal to unavailable without retrying", async () => {
    const ctl = new AbortController();
    const fetchImpl = vi.fn(hang);
    const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
    const p = callJson({
      db,
      kind: "capture",
      system: "s",
      user: "u",
      schema,
      env,
      fetchImpl,
      sleep,
      signal: ctl.signal,
    });
    await Promise.resolve();
    ctl.abort();
    const r = await p;
    expect(r).toMatchObject({ ok: false, code: "unavailable" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe("callJson runtime key", () => {
  it("sends the runtime key when the env has none", async () => {
    const slot = globalThis as Record<symbol, unknown>;
    slot[Symbol.for("planner.apiKey")] = "sk-runtime-key-456";
    try {
      const { fetchImpl, sleep } = setup([reply('{"ok":true}')]);
      const r = await callJson({
        db,
        kind: "capture",
        system: "s",
        user: "u",
        schema,
        env: asEnv({}),
        fetchImpl,
        sleep,
      });
      expect(r.ok).toBe(true);
      const headers = fetchImpl.mock.calls[0]?.[1]?.headers as Record<
        string,
        string
      >;
      expect(headers.Authorization).toBe("Bearer sk-runtime-key-456");
      expect(hasApiKey(asEnv({}))).toBe(true);
    } finally {
      delete slot[Symbol.for("planner.apiKey")];
    }
  });
});
