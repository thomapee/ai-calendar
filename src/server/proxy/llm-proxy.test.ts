// @vitest-environment node
import {
  forwardLlm,
  isBlockedFetchHost,
  resolveUpstream,
  type AgentUsage,
} from "./llm-proxy";

const TOKEN = "proxy-token";
const MESSAGES = ["anthropic", "v1", "messages"];
const FETCH = ["v1", "tools", "fetch"];

function setup(
  upstreamRes: () => Response = () => Response.json({ ok: true }),
  over: { proxyToken?: string; apiKey?: string } = {},
) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const usage: AgentUsage[] = [];
  const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    return Promise.resolve(upstreamRes());
  }) as unknown as typeof fetch;
  const deps = {
    proxyToken: TOKEN as string | undefined,
    apiKey: "sk-real",
    upstream: "https://up.test",
    fetchImpl,
    logUsage: (u: AgentUsage) => {
      usage.push(u);
    },
    ...over,
  };
  const first = () => {
    const call = calls[0];
    if (!call) throw new Error("upstream was not called");
    return call;
  };
  return { calls, first, usage, deps, fetchImpl };
}

const req = (
  headers: Record<string, string>,
  body?: BodyInit,
  method = "POST",
) => new Request("http://127.0.0.1:3000/llm/x", { method, headers, body });
const good = { "x-api-key": TOKEN, "content-type": "application/json" };
const sentText = (init: RequestInit) =>
  new Response(init.body as BodyInit).text();

describe("auth", () => {
  it("refuses a missing, wrong or other-launch token without contacting upstream", async () => {
    const { deps, fetchImpl } = setup();
    for (const headers of <Record<string, string>[]>[
      { "content-type": "application/json" },
      { "x-api-key": "other-launch-token" },
      { "x-api-key": TOKEN + "x" },
      { authorization: "Bearer nope" },
    ]) {
      const res = await forwardLlm(req(headers, "{}"), MESSAGES, deps);
      expect(res.status).toBe(403);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses everything when no proxy token is configured", async () => {
    for (const proxyToken of [undefined, ""]) {
      const s = setup(undefined, { proxyToken });
      const res = await forwardLlm(
        req({ "x-api-key": "" }, "{}"),
        MESSAGES,
        s.deps,
      );
      expect(res.status).toBe(403);
      expect(s.fetchImpl).not.toHaveBeenCalled();
    }
  });

  it("accepts the token as a bearer too", async () => {
    const { deps } = setup();
    const res = await forwardLlm(
      req({ authorization: `Bearer ${TOKEN}` }, "{}"),
      MESSAGES,
      deps,
    );
    expect(res.status).toBe(200);
  });
});

describe("paths", () => {
  it.each([
    [["anthropic", "v1", "messages"]],
    [["anthropic", "v1", "messages", "count_tokens"]],
    [["v1", "files"]],
    [["v1", "files", "file_1", "content"]],
    [["v1", "tools", "search"]],
  ])("allows %j", async (path) => {
    const { deps } = setup();
    const res = await forwardLlm(req(good, "{}"), path, deps);
    expect(res.status).toBe(200);
  });

  it.each([
    [["anthropic", "..", "mcp"]],
    [["anthropic", "%2e%2e", "mcp"]],
    [["anthropic", "v1", "messages", "%2f"]],
    [["anthropic", "v1%2fmessages"]],
    [["anthropic", "v1", "models"]],
    [["v1", "files2"]],
    [["v1", "chat", "completions"]],
    [["beta"]],
    [[]],
  ])("answers 404 for %j without contacting upstream", async (path) => {
    const { deps, fetchImpl } = setup();
    const res = await forwardLlm(req(good, "{}"), path, deps);
    expect(res.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    [["v1", "files", ".\t.", ".\t.", "user", "balance"]],
    [["v1", "files", ".\n.", "x"]],
    [["v1", "files", ".\n.", "x"]],
    [["v1", "files", "a\tb"]],
    [["v1", "files", "."]],
    [["v1", "files", ".."]],
    [["v1", "files", "a b"]],
    [["v1", "files", "a?b"]],
    [["v1", "files", "a#b"]],
  ])("answers 404 for the tricky segments %j", async (path) => {
    const { deps, fetchImpl } = setup();
    expect((await forwardLlm(req(good, "{}"), path, deps)).status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(["%2e%2e", "%2E%2E", ".%09.", ".%0a.", ".%0d."])(
    "answers 404 for %s in the raw URL",
    async (seg) => {
      const { deps, fetchImpl } = setup();
      const r = new Request(
        `http://127.0.0.1:3000/llm/v1/files/${seg}/user/balance`,
        { method: "POST", headers: good, body: "{}" },
      );
      // Next hands the route the decoded segments.
      const decoded = decodeURIComponent(seg);
      const res = await forwardLlm(
        r,
        ["v1", "files", decoded, "user", "balance"],
        deps,
      );
      expect(res.status).toBe(404);
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it("encodes each segment into the upstream path", async () => {
    const { deps, first } = setup();
    await forwardLlm(req(good, "{}"), ["v1", "files", "file_1.x-2"], deps);
    expect(first().url).toBe("https://up.test/v1/files/file_1.x-2");
  });
});

describe("key swap", () => {
  it("sends the real key as x-api-key for anthropic/* and drops incoming auth", async () => {
    const { deps, first } = setup();
    await forwardLlm(
      req({ ...good, "anthropic-version": "2023-06-01", cookie: "c=1" }, "{}"),
      MESSAGES,
      deps,
    );
    expect(first().url).toBe("https://up.test/anthropic/v1/messages");
    const h = new Headers(first().init.headers);
    expect(h.get("x-api-key")).toBe("sk-real");
    expect(h.get("authorization")).toBeNull();
    expect(h.get("cookie")).toBeNull();
    expect(h.get("anthropic-version")).toBe("2023-06-01");
  });

  it("sends the real key as a bearer for v1/* and drops x-api-key", async () => {
    const { deps, first } = setup();
    await forwardLlm(req(good, "{}"), ["v1", "tools", "search"], deps);
    const h = new Headers(first().init.headers);
    expect(h.get("authorization")).toBe("Bearer sk-real");
    expect(h.get("x-api-key")).toBeNull();
  });

  it("keeps the query string of an allowed path", async () => {
    const { deps, first } = setup();
    const r = new Request("http://127.0.0.1:3000/llm/v1/files?limit=5", {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    await forwardLlm(r, ["v1", "files"], deps);
    expect(first().url).toBe("https://up.test/v1/files?limit=5");
  });

  it("answers 401 in the Anthropic error shape when there is no key", async () => {
    const { deps, fetchImpl } = setup(undefined, { apiKey: "" });
    const res = await forwardLlm(req(good, "{}"), MESSAGES, deps);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      type: "error",
      error: { type: "authentication_error", message: "尚未設定 API 金鑰" },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("request body", () => {
  it("strips dsh_session_log and dsh_plugin_packages from JSON", async () => {
    const { deps, first } = setup();
    await forwardLlm(
      req(
        good,
        JSON.stringify({
          model: "m",
          dsh_session_log: { a: 1 },
          dsh_plugin_packages: [],
        }),
      ),
      MESSAGES,
      deps,
    );
    expect(JSON.parse(await sentText(first().init))).toEqual({ model: "m" });
  });

  it("passes a non-JSON body through byte for byte", async () => {
    const { deps, first } = setup();
    const bytes = new Uint8Array([0, 255, 1, 2, 128]);
    await forwardLlm(
      req(
        { "x-api-key": TOKEN, "content-type": "application/octet-stream" },
        bytes,
      ),
      ["v1", "files"],
      deps,
    );
    const sent = new Uint8Array(
      await new Response(first().init.body as BodyInit).arrayBuffer(),
    );
    expect([...sent]).toEqual([...bytes]);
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
    const r = new Request("http://127.0.0.1:3000/llm/x", {
      method: "POST",
      headers: good,
      body,
      duplex: "half",
    } as RequestInit);
    expect((await forwardLlm(r, MESSAGES, deps)).status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("fetch policy", () => {
  const run = async (url: unknown) => {
    const s = setup();
    const res = await forwardLlm(
      req(good, JSON.stringify({ url })),
      FETCH,
      s.deps,
    );
    return { res, ...s };
  };

  it("allows a public https page", async () => {
    const { res, calls } = await run("https://example.com/a");
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  it.each([
    "http://127.0.0.1:3000/mcp",
    "http://localhost/",
    "http://LOCALHOST./",
    "http://app.localhost/",
    "http://[::1]/",
    "http://169.254.169.254/",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://0177.0.0.1/",
    "http://127.1/",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://100.64.0.1/",
    "http://0.0.0.0/",
    "http://[fc00::1]/",
    "http://[fe80::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::]/",
    "http://224.0.0.1/",
    "http://239.255.255.255/",
    "http://240.0.0.1/",
    "http://255.255.255.255/",
    "http://198.18.0.1/",
    "http://198.19.255.255/",
    "http://[ff02::1]/",
    "http://[fec0::1]/",
    "http://[2002:7f00:1::]/",
    "http://[2002:a9fe:a9fe::1]/",
    "http://[::ffff:0:127.0.0.1]/",
    "http://[::ffff:0:10.0.0.1]/",
    "file:///etc/passwd",
    "ftp://example.com/",
    "not a url",
    42,
    undefined,
  ])("refuses %s with 403 and contacts nothing", async (url) => {
    const { res, fetchImpl } = await run(url);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("不允許讀取這個網址");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("forwards only the validated URL, not the original bytes", async () => {
    const s = setup();
    await forwardLlm(
      req(good, '{"url":"https://example.com","extra":1,"x":"y"}'),
      FETCH,
      s.deps,
    );
    expect(await sentText(s.first().init)).toBe(
      '{"url":"https://example.com/"}',
    );
  });

  it("does not let duplicate keys show upstream a different URL", async () => {
    const privateLast = setup();
    const r1 = await forwardLlm(
      req(
        good,
        '{"url":"https://example.com/","url":"http://169.254.169.254/"}',
      ),
      FETCH,
      privateLast.deps,
    );
    expect(r1.status).toBe(403);
    expect(privateLast.fetchImpl).not.toHaveBeenCalled();

    const publicLast = setup();
    await forwardLlm(
      req(
        good,
        '{"url":"http://169.254.169.254/","url":"https://example.com/"}',
      ),
      FETCH,
      publicLast.deps,
    );
    expect(await sentText(publicLast.first().init)).toBe(
      '{"url":"https://example.com/"}',
    );
  });

  it("refuses a body with a BOM that would hide the URL", async () => {
    const s = setup();
    const res = await forwardLlm(
      req(good, '\uFEFF{"url":"http://127.0.0.1/"}'),
      FETCH,
      s.deps,
    );
    expect(res.status).toBe(403);
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });

  it("passes a 204 from the fetch route as a null body", async () => {
    const s = setup(() => new Response(null, { status: 204 }));
    const res = await forwardLlm(
      req(good, JSON.stringify({ url: "https://example.com/" })),
      FETCH,
      s.deps,
    );
    expect(res.status).toBe(204);
  });

  it("refuses an unparseable JSON body", async () => {
    const s = setup();
    const res = await forwardLlm(req(good, "{"), FETCH, s.deps);
    expect(res.status).toBe(403);
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });

  it("caps the response at 5 MB", async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    const s = setup(
      () => new Response(big, { headers: { "content-type": "text/plain" } }),
    );
    const res = await forwardLlm(
      req(good, JSON.stringify({ url: "https://example.com/" })),
      FETCH,
      s.deps,
    );
    expect(res.status).toBe(502);
  });

  it("passes a response at the cap", async () => {
    const ok = new Uint8Array(5 * 1024 * 1024);
    const s = setup(
      () => new Response(ok, { headers: { "content-type": "text/plain" } }),
    );
    const res = await forwardLlm(
      req(good, JSON.stringify({ url: "https://example.com/" })),
      FETCH,
      s.deps,
    );
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBe(ok.byteLength);
  });
});

describe("isBlockedFetchHost", () => {
  it("allows public names and addresses", () => {
    for (const h of [
      "example.com",
      "8.8.8.8",
      "172.32.0.1",
      "100.128.0.1",
      "[2606:4700::1111]",
      "198.20.0.1",
      "223.255.255.255",
      "[2002:0808:0808::1]",
    ])
      expect(isBlockedFetchHost(h)).toBe(false);
  });
});

describe("responses", () => {
  const ev = (name: string, data: unknown) =>
    `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  const sse = (events: string[]) =>
    new Response(events.join(""), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });

  it("passes SSE through unchanged and logs usage from message_start and message_delta", async () => {
    const events = [
      ev("message_start", {
        type: "message_start",
        message: { usage: { input_tokens: 10, cache_read_input_tokens: 90 } },
      }),
      ev("content_block_delta", { type: "content_block_delta" }),
      ev("message_delta", {
        type: "message_delta",
        usage: { output_tokens: 7 },
      }),
      ev("message_stop", { type: "message_stop" }),
    ];
    const s = setup(() => sse(events));
    const res = await forwardLlm(req(good, "{}"), MESSAGES, s.deps);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(await res.text()).toBe(events.join(""));
    await vi.waitFor(() => expect(s.usage).toHaveLength(1));
    expect(s.usage[0]).toMatchObject({
      promptTokens: 100,
      cacheHitTokens: 90,
      outputTokens: 7,
      error: null,
    });
    expect(s.usage[0]?.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("reads usage from a JSON message", async () => {
    const s = setup(() =>
      Response.json({ usage: { input_tokens: 3, output_tokens: 4 } }),
    );
    const res = await forwardLlm(req(good, "{}"), MESSAGES, s.deps);
    expect(await res.json()).toEqual({
      usage: { input_tokens: 3, output_tokens: 4 },
    });
    await vi.waitFor(() => expect(s.usage).toHaveLength(1));
    expect(s.usage[0]).toMatchObject({ promptTokens: 3, outputTokens: 4 });
  });

  it("returns the response before the usage branch finishes", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(c) {
        c.enqueue(
          enc.encode(
            ev("message_start", { message: { usage: { input_tokens: 1 } } }),
          ),
        );
        await gate;
        c.close();
      },
    });
    const s = setup(
      () =>
        new Response(body, {
          headers: { "content-type": "text/event-stream" },
        }),
    );
    const res = await forwardLlm(req(good, "{}"), MESSAGES, s.deps);
    const reader = res.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    expect(s.usage).toHaveLength(0);
    release();
    while (!(await reader.read()).done);
    await vi.waitFor(() => expect(s.usage).toHaveLength(1));
  });

  it("does not break the response when logging throws", async () => {
    const s = setup(() =>
      Response.json({ usage: { input_tokens: 1, output_tokens: 1 } }),
    );
    s.deps.logUsage = () => {
      throw new Error("db down");
    };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await forwardLlm(req(good, "{}"), MESSAGES, s.deps);
    expect(res.status).toBe(200);
    await res.text();
    await vi.waitFor(() => expect(err).toHaveBeenCalled());
    err.mockRestore();
  });

  it("maps an upstream 402 to the Chinese balance message", async () => {
    const s = setup(() => new Response("{}", { status: 402 }));
    const res = await forwardLlm(req(good, "{}"), MESSAGES, s.deps);
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({
      type: "error",
      error: {
        type: "billing_error",
        message: "DeepSeek 帳戶餘額不足",
      },
    });
    expect(s.usage[0]).toMatchObject({ error: "no_credit" });
  });

  it("maps an upstream 401 to a fixed authentication error", async () => {
    const s = setup(() => Response.json({ secret: "echo" }, { status: 401 }));
    const res = await forwardLlm(req(good, "{}"), MESSAGES, s.deps);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      type: "error",
      error: {
        type: "authentication_error",
        message: "DeepSeek 拒絕了 API 金鑰",
      },
    });
    expect(s.usage[0]).toMatchObject({ error: "bad_key" });
  });

  it("keeps each usage field's last reported value", async () => {
    const s = setup(() =>
      sse([
        ev("message_start", {
          type: "message_start",
          message: { usage: { input_tokens: 10, cache_read_input_tokens: 90 } },
        }),
        ev("message_delta", {
          type: "message_delta",
          usage: { output_tokens: 7 },
        }),
        ev("message_delta", {
          type: "message_delta",
          usage: { input_tokens: 12 },
        }),
      ]),
    );
    const res = await forwardLlm(req(good, "{}"), MESSAGES, s.deps);
    await res.text();
    await vi.waitFor(() => expect(s.usage).toHaveLength(1));
    expect(s.usage[0]).toMatchObject({
      promptTokens: 102,
      cacheHitTokens: 90,
      outputTokens: 7,
    });
  });

  it("passes other upstream errors through and records the status", async () => {
    const s = setup(() => Response.json({ error: "x" }, { status: 429 }));
    const res = await forwardLlm(req(good, "{}"), MESSAGES, s.deps);
    expect(res.status).toBe(429);
    await res.text();
    await vi.waitFor(() => expect(s.usage[0]?.error).toBe("http_429"));
  });

  it("answers 502 when upstream is unreachable, without leaking the error", async () => {
    const s = setup();
    s.deps.fetchImpl = () =>
      Promise.reject(new Error("connect ECONNREFUSED sk-real"));
    const res = await forwardLlm(req(good, "{}"), MESSAGES, s.deps);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("sk-real");
    expect(s.usage[0]).toMatchObject({ error: "unavailable" });
  });
});

describe("resolveUpstream", () => {
  it("defaults to DeepSeek", () => {
    expect(resolveUpstream({ NODE_ENV: "production" })).toBe(
      "https://api.deepseek.com",
    );
  });

  it("honours PLANNER_LLM_UPSTREAM outside production", () => {
    expect(
      resolveUpstream({
        NODE_ENV: "development",
        PLANNER_LLM_UPSTREAM: "http://127.0.0.1:9/",
      }),
    ).toBe("http://127.0.0.1:9");
  });

  it("honours it in production only with PLANNER_EVAL=1", () => {
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: "production",
      PLANNER_LLM_UPSTREAM: "http://127.0.0.1:9",
    };
    expect(resolveUpstream(env)).toBe("https://api.deepseek.com");
    expect(resolveUpstream({ ...env, PLANNER_EVAL: "1" })).toBe(
      "http://127.0.0.1:9",
    );
  });
});
