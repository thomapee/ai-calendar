// @vitest-environment node
import {
  AGENT_ERROR_MARKERS,
  AGENT_MODELS,
  UpstreamBreaker,
  forwardLlm,
  resolveUpstream,
  type AgentUsage,
  type LlmDeps,
} from "./llm-proxy";

const TOKEN = "proxy-token";
const STREAM = ["v1beta", "models", "gemini-4-hydrogen:streamGenerateContent"];
const GENERATE = ["v1beta", "models", "gemini-4-hydrogen:generateContent"];

function setup(
  upstreamRes: () => Response = () => Response.json({ ok: true }),
  over: Partial<LlmDeps> = {},
) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const usage: AgentUsage[] = [];
  let clock = 1_000_000;
  const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    return Promise.resolve(upstreamRes());
  }) as unknown as typeof fetch;
  const deps: LlmDeps = {
    proxyToken: TOKEN,
    apiKey: "AIza-real",
    upstream: "https://up.test",
    fetchImpl,
    logUsage: (u: AgentUsage) => {
      usage.push(u);
    },
    breaker: new UpstreamBreaker(() => clock),
    ...over,
  };
  const first = () => {
    const call = calls[0];
    if (!call) throw new Error("upstream was not called");
    return call;
  };
  return {
    calls,
    first,
    usage,
    deps,
    fetchImpl,
    tick: (ms: number) => (clock += ms),
  };
}

const URL_OF = (path: string[], query = "?alt=sse") =>
  `http://127.0.0.1:3000/llm/${path.join("/")}${query}`;
const req = (
  headers: Record<string, string>,
  body: BodyInit | undefined = "{}",
  { path = STREAM, query = "?alt=sse", method = "POST" } = {},
) => new Request(URL_OF(path, query), { method, headers, body });
const good = { "x-goog-api-key": TOKEN, "content-type": "application/json" };
const errorBody = async (res: Response) =>
  ((await res.json()) as { error: { code: number; message: string } }).error;
/** Waits until the usage branch has been read to its end. */
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("constants", () => {
  it("allows only gemini-4-hydrogen and names the three markers", () => {
    expect(AGENT_MODELS).toEqual(["gemini-4-hydrogen"]);
    expect(AGENT_ERROR_MARKERS).toEqual({
      bad_key: "PLANNER_BAD_KEY",
      no_credit: "PLANNER_NO_CREDIT",
      no_key: "PLANNER_NO_KEY",
    });
  });
});

describe("auth", () => {
  it("accepts the proxy token only as x-goog-api-key", async () => {
    const { deps, first } = setup();
    const res = await forwardLlm(req(good), STREAM, deps);
    expect(res.status).toBe(200);
    expect(first().url).toBe(
      "https://up.test/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse",
    );
  });

  it("refuses a ?key= query, a bearer and a wrong token without contacting upstream", async () => {
    const { deps, fetchImpl } = setup();
    const cases: Array<[Record<string, string>, string]> = [
      [{ "content-type": "application/json" }, `?alt=sse&key=${TOKEN}`],
      [good, `?alt=sse&key=${TOKEN}`],
      [{ authorization: `Bearer ${TOKEN}` }, "?alt=sse"],
      [{ "x-api-key": TOKEN }, "?alt=sse"],
      [{ "x-goog-api-key": TOKEN + "x" }, "?alt=sse"],
      [{ "x-goog-api-key": "other-launch" }, "?alt=sse"],
    ];
    for (const [headers, query] of cases) {
      const res = await forwardLlm(req(headers, "{}", { query }), STREAM, deps);
      expect(res.status, JSON.stringify([headers, query])).toBe(403);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses everything with no token configured", async () => {
    for (const proxyToken of [undefined, ""]) {
      const s = setup(undefined, { proxyToken });
      const res = await forwardLlm(
        req({ "x-goog-api-key": "" }),
        STREAM,
        s.deps,
      );
      expect(res.status).toBe(403);
      expect(s.fetchImpl).not.toHaveBeenCalled();
    }
  });
});

describe("paths", () => {
  it("passes streamGenerateContent, generateContent and countTokens of gemini-4-hydrogen", async () => {
    for (const method of [
      "streamGenerateContent",
      "generateContent",
      "countTokens",
    ]) {
      const { deps, first } = setup();
      const path = ["v1beta", "models", `gemini-4-hydrogen:${method}`];
      const res = await forwardLlm(req(good, "{}", { path }), path, deps);
      expect(res.status).toBe(200);
      expect(first().url).toContain(
        `/v1beta/models/gemini-4-hydrogen:${method}`,
      );
    }
  });

  it("answers 404 for any other model, method or route", async () => {
    const { deps, fetchImpl } = setup();
    const paths = [
      ["v1beta", "models", "gemini-3.1-pro-preview:generateContent"],
      ["v1beta", "models"],
      ["v1beta", "models", "gemini-4-hydrogen:embedContent"],
      ["v1beta", "models", "gemini-4-hydrogen"],
      ["v1", "models", "gemini-4-hydrogen:generateContent"],
      ["v1beta", "models", "gemini-4-hydrogen:generateContent", "x"],
      ["anthropic", "v1", "messages"],
      ["v1", "tools", "fetch"],
      ["v1beta", "files"],
    ];
    for (const path of paths) {
      const res = await forwardLlm(req(good, "{}", { path }), path, deps);
      expect(res.status, path.join("/")).toBe(404);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("answers 404 for %2f and .. in the raw path", async () => {
    const { deps, fetchImpl } = setup();
    for (const raw of [
      "http://127.0.0.1:3000/llm/v1beta/models%2fgemini-4-hydrogen:generateContent",
      "http://127.0.0.1:3000/llm/v1beta/models%5cgemini-4-hydrogen:generateContent",
    ]) {
      const r = new Request(raw, { method: "POST", headers: good, body: "{}" });
      expect((await forwardLlm(r, GENERATE, deps)).status, raw).toBe(404);
    }
    // Next hands the route decoded segments; a .. segment never matches.
    const dots = ["v1beta", "..", "gemini-4-hydrogen:generateContent"];
    expect((await forwardLlm(req(good), dots, deps)).status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("key swap", () => {
  it("sends the real key as x-goog-api-key, forwards only content-type and accept, and drops every query parameter except alt=sse", async () => {
    const { deps, first } = setup();
    const r = req(
      {
        ...good,
        accept: "text/event-stream",
        "x-goog-api-client": "gl-node/24",
        "user-agent": "GeminiCLI/0.68.0",
        cookie: "a=b",
        "x-planner-extra": "1",
      },
      '{"contents":[]}',
      { query: "?alt=sse&foo=bar&%24alt=json" },
    );
    await forwardLlm(r, STREAM, deps);
    const { url, init } = first();
    expect(url).toBe(
      "https://up.test/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse",
    );
    const headers = new Headers(init.headers);
    expect([...headers.keys()].sort()).toEqual([
      "accept",
      "content-type",
      "x-goog-api-key",
    ]);
    expect(headers.get("x-goog-api-key")).toBe("AIza-real");
    expect(await new Response(init.body as BodyInit).text()).toBe(
      '{"contents":[]}',
    );
  });

  it("drops a query that is not exactly alt=sse", async () => {
    const { deps, first } = setup();
    await forwardLlm(
      req(good, "{}", { path: GENERATE, query: "?alt=json" }),
      GENERATE,
      deps,
    );
    expect(first().url).toBe(
      "https://up.test/v1beta/models/gemini-4-hydrogen:generateContent",
    );
  });
});

describe("usage", () => {
  const sse = (...events: unknown[]) =>
    new Response(
      events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join(""),
      { headers: { "content-type": "text/event-stream" } },
    );

  it("logs the last SSE usageMetadata as prompt, cacheHit and output", async () => {
    const { deps, usage } = setup(() =>
      sse(
        { candidates: [], usageMetadata: { promptTokenCount: 1 } },
        {
          candidates: [],
          usageMetadata: {
            promptTokenCount: 1000,
            toolUsePromptTokenCount: 50,
            cachedContentTokenCount: 400,
            candidatesTokenCount: 30,
            thoughtsTokenCount: 70,
          },
        },
      ),
    );
    const res = await forwardLlm(req(good), STREAM, deps);
    expect(await res.text()).toContain("usageMetadata");
    await settle();
    expect(usage).toEqual([
      {
        promptTokens: 1050,
        cacheHitTokens: 400,
        outputTokens: 100,
        latencyMs: expect.any(Number) as number,
        error: null,
      },
    ]);
  });

  it("reads usage from a JSON generateContent body", async () => {
    const { deps, usage } = setup(() =>
      Response.json({
        candidates: [],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 },
      }),
    );
    const res = await forwardLlm(
      req(good, "{}", { path: GENERATE, query: "" }),
      GENERATE,
      deps,
    );
    await res.text();
    await settle();
    expect(usage).toMatchObject([
      { promptTokens: 10, cacheHitTokens: null, outputTokens: 2, error: null },
    ]);
  });

  it("returns the stream before usage finishes", async () => {
    let push!: (s: string) => void;
    let end!: () => void;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        push = (s) => c.enqueue(new TextEncoder().encode(s));
        end = () => c.close();
      },
    });
    const { deps, usage } = setup(
      () =>
        new Response(body, {
          headers: { "content-type": "text/event-stream" },
        }),
    );
    const res = await forwardLlm(req(good), STREAM, deps);
    expect(res.status).toBe(200);
    push(
      'data: {"candidates":[{"content":{"parts":[{"text":"好"}]}}]}\r\n\r\n',
    );
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toContain("好");
    expect(usage).toEqual([]);
    push('data: {"usageMetadata":{"promptTokenCount":5}}\r\n\r\n');
    end();
    while (!(await reader.read()).done);
    await settle();
    expect(usage).toMatchObject([{ promptTokens: 5 }]);
  });

  it("a throwing logUsage does not break the response", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps } = setup(
      () => sse({ usageMetadata: { promptTokenCount: 1 } }),
      {
        logUsage: () => {
          throw new Error("db locked");
        },
      },
    );
    const res = await forwardLlm(req(good), STREAM, deps);
    expect(await res.text()).toContain("usageMetadata");
    await settle();
    error.mockRestore();
  });
});

describe("errors", () => {
  const google = (status: number, message: string, extra = "") =>
    new Response(
      `{"error":{"code":${status},"message":"${message}","status":"X"${extra}}}`,
      { status, headers: { "content-type": "application/json" } },
    );

  it('a 400 "API key not valid" becomes 400 PLANNER_BAD_KEY', async () => {
    const { deps, usage } = setup(() =>
      google(400, "API key not valid. Please pass a valid API key."),
    );
    const res = await forwardLlm(req(good), STREAM, deps);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: {
        code: 400,
        message: "PLANNER_BAD_KEY",
        status: "INVALID_ARGUMENT",
      },
    });
    expect(usage).toMatchObject([{ error: "bad_key" }]);
  });

  it("a daily-quota or depleted-credit 429 becomes 400 PLANNER_NO_CREDIT, so Gemini CLI does not retry", async () => {
    for (const upstream of [
      () => google(429, "Quota exceeded for metric: requests per day"),
      () => google(429, "Your prepayment credits are depleted."),
      () => google(402, "Your prepayment credits are depleted."),
    ]) {
      const { deps, usage } = setup(upstream);
      const res = await forwardLlm(req(good), STREAM, deps);
      expect(res.status).toBe(400);
      expect((await errorBody(res)).message).toBe("PLANNER_NO_CREDIT");
      expect(usage).toMatchObject([{ error: "no_credit" }]);
    }
  });

  it("a short rate-limit 429 passes through, so Gemini CLI backs off", async () => {
    const { deps, usage } = setup(() =>
      google(429, "Resource exhausted. Please retry in 3s."),
    );
    const res = await forwardLlm(req(good), STREAM, deps);
    expect(res.status).toBe(429);
    expect((await errorBody(res)).message).toContain("retry in 3s");
    expect(usage).toMatchObject([{ error: "http_429" }]);
  });

  it("no key → 400 PLANNER_NO_KEY without contacting upstream", async () => {
    const { deps, fetchImpl, usage } = setup(undefined, { apiKey: "" });
    const res = await forwardLlm(req(good), STREAM, deps);
    expect(res.status).toBe(400);
    expect((await errorBody(res)).message).toBe("PLANNER_NO_KEY");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(usage).toMatchObject([{ error: "no_key" }]);
  });

  it("a 503 passes through and logs http_503", async () => {
    const { deps, usage } = setup(() =>
      google(503, "The model is overloaded."),
    );
    const res = await forwardLlm(req(good), STREAM, deps);
    expect(res.status).toBe(503);
    expect((await errorBody(res)).code).toBe(503);
    expect(usage).toMatchObject([{ error: "http_503" }]);
  });

  it("after 3 upstream 503s within 60 s the proxy answers 400 PLANNER_UNAVAILABLE for the next 30 s, so the student sees 重試 instead of minutes of 思考中", async () => {
    const s = setup(() => google(503, "overloaded"));
    for (let i = 0; i < 3; i++) {
      expect((await forwardLlm(req(good), STREAM, s.deps)).status).toBe(503);
      s.tick(10_000);
    }
    const res = await forwardLlm(req(good), STREAM, s.deps);
    expect(res.status).toBe(400);
    expect((await errorBody(res)).message).toBe("PLANNER_UNAVAILABLE");
    expect(s.fetchImpl).toHaveBeenCalledTimes(3);
    expect(s.usage.at(-1)).toMatchObject({ error: "unavailable" });
    s.tick(30_000);
    expect((await forwardLlm(req(good), STREAM, s.deps)).status).toBe(503);
    expect(s.fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("503s spread over more than 60 s do not trip it", async () => {
    const s = setup(() => google(503, "overloaded"));
    for (let i = 0; i < 4; i++) {
      expect((await forwardLlm(req(good), STREAM, s.deps)).status).toBe(503);
      s.tick(31_000);
    }
    expect(s.fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("an unreachable upstream → 502 without echoing the error", async () => {
    const { deps, usage } = setup();
    deps.fetchImpl = () =>
      Promise.reject(new Error("connect ECONNREFUSED AIza-real"));
    const res = await forwardLlm(req(good), STREAM, deps);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("ECONNREFUSED");
    expect(usage).toMatchObject([{ error: "unavailable" }]);
  });

  it("reads at most 4 KB of an error body", async () => {
    const long = "x".repeat(10_000) + "API key not valid";
    const { deps } = setup(() => google(400, long));
    const res = await forwardLlm(req(good), STREAM, deps);
    // The marker is past the first 4 KB, so it is not seen.
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("PLANNER_BAD_KEY");
  });

  it("answers 413 over 20 MB, counted from the stream", async () => {
    const { deps, fetchImpl } = setup();
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent++ >= 25) return c.close();
        c.enqueue(chunk);
      },
    });
    const r = new Request(URL_OF(STREAM), {
      method: "POST",
      headers: good,
      body,
      duplex: "half",
    } as RequestInit);
    expect((await forwardLlm(r, STREAM, deps)).status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("resolveUpstream", () => {
  it("defaults to Google and honours PLANNER_LLM_UPSTREAM only outside production or with PLANNER_EVAL=1", () => {
    const google = "https://generativelanguage.googleapis.com";
    expect(resolveUpstream({ NODE_ENV: "production" })).toBe(google);
    expect(
      resolveUpstream({
        NODE_ENV: "production",
        PLANNER_LLM_UPSTREAM: "http://127.0.0.1:9/",
      }),
    ).toBe(google);
    expect(
      resolveUpstream({
        NODE_ENV: "production",
        PLANNER_EVAL: "1",
        PLANNER_LLM_UPSTREAM: "http://127.0.0.1:9/",
      }),
    ).toBe("http://127.0.0.1:9");
    expect(
      resolveUpstream({
        NODE_ENV: "test",
        PLANNER_LLM_UPSTREAM: "http://127.0.0.1:9",
      }),
    ).toBe("http://127.0.0.1:9");
  });
});
