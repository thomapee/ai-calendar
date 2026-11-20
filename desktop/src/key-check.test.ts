// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { checkGeminiKey, keyCheckEndpoint, NO_PAID_CREDIT } from "./key-check";

const KEY = "AIza-test-key-0123456789";
const gemini = (code: number, message: string) =>
  new Response(JSON.stringify([{ error: { code, message, status: "X" } }]), {
    status: code,
  });

describe("checkGeminiKey", () => {
  it("makes one 1-token gemini-4-hydrogen call with the key", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        Response.json({ choices: [{ message: { content: "o" } }] }),
      ),
    );
    await expect(checkGeminiKey(KEY, fetchImpl)).resolves.toEqual({
      ok: true,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    );
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(init?.body as string) as {
      model: string;
      max_tokens: number;
    };
    expect(body.model).toBe("gemini-4-hydrogen");
    expect(body.max_tokens).toBe(1);
  });

  it.each([
    [400, "API key not valid. Please pass a valid API key."],
    [401, "x"],
    [403, "API key not valid. Please pass a valid API key."],
    [403, "API_KEY_INVALID"],
  ])("refuses a key Google rejects (%i %s)", async (status, message) => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(gemini(status, message)),
    );
    await expect(checkGeminiKey(KEY, fetchImpl)).resolves.toEqual({
      ok: false,
      error: "Gemini API 金鑰無效",
    });
  });

  it.each([
    [
      429,
      "Quota exceeded for metric: generate_content_free_tier_input_token_count, limit: 0, model: gemini-4-hydrogen",
    ],
    [402, "Your prepayment credits are depleted."],
  ])(
    "keeps a key without paid credit, with a warning (%i)",
    async (status, message) => {
      const fetchImpl = vi.fn<typeof fetch>(() =>
        Promise.resolve(gemini(status, message)),
      );
      await expect(checkGeminiKey(KEY, fetchImpl)).resolves.toEqual({
        ok: true,
        warning: NO_PAID_CREDIT,
      });
      expect(NO_PAID_CREDIT).toBe("這把金鑰沒有付費額度，AI 代理無法使用");
    },
  );

  it.each([
    "Your project has been denied access. Please contact support.",
    "User location is not supported for the API use.",
    "The model is not enabled for this project.",
  ])(
    "keeps the key, unchecked, on a 403 that is not about the key: %s",
    async (message) => {
      const fetchImpl = vi.fn<typeof fetch>(() =>
        Promise.resolve(gemini(403, message)),
      );
      await expect(checkGeminiKey(KEY, fetchImpl)).resolves.toEqual({
        ok: true,
      });
    },
  );

  it("keeps the key when Google cannot be reached or is busy", async () => {
    const offline = vi.fn<typeof fetch>(() =>
      Promise.reject(new TypeError("fetch failed")),
    );
    await expect(checkGeminiKey(KEY, offline)).resolves.toEqual({ ok: true });
    const busy = vi.fn<typeof fetch>(() =>
      Promise.resolve(gemini(503, "overloaded")),
    );
    await expect(checkGeminiKey(KEY, busy)).resolves.toEqual({ ok: true });
  });
});

const GOOGLE =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

describe("keyCheckEndpoint", () => {
  it("production ignores PLANNER_KEY_CHECK_URL", () => {
    expect(
      keyCheckEndpoint(
        { PLANNER_KEY_CHECK_URL: "http://127.0.0.1:9/check" },
        false,
      ),
    ).toBe(GOOGLE);
  });

  it("the packaged-test harness may point it at a local mock", () => {
    expect(
      keyCheckEndpoint(
        { PLANNER_KEY_CHECK_URL: "http://127.0.0.1:9/check" },
        true,
      ),
    ).toBe("http://127.0.0.1:9/check");
  });

  it("falls back to Google without a valid http URL", () => {
    expect(keyCheckEndpoint({}, true)).toBe(GOOGLE);
    expect(keyCheckEndpoint({ PLANNER_KEY_CHECK_URL: "not a url" }, true)).toBe(
      GOOGLE,
    );
    expect(
      keyCheckEndpoint({ PLANNER_KEY_CHECK_URL: "file:///C:/x" }, true),
    ).toBe(GOOGLE);
  });

  it("checkGeminiKey calls the endpoint it is given", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("{}", { status: 404 })),
    );
    await expect(
      checkGeminiKey(KEY, fetchImpl, "http://127.0.0.1:9/check"),
    ).resolves.toEqual({ ok: true });
    expect(fetchImpl.mock.calls[0]![0]).toBe("http://127.0.0.1:9/check");
  });
});
