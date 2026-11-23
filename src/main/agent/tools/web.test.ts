import { fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { runTools } from "./test-run";
import { realUrl, SEARCH_MODEL, webTools, type WebDeps } from "./web";

type Call = { url: string; init: RequestInit };

function setup(
  over: Partial<WebDeps> & { respond?: () => Promise<Response> } = {},
) {
  const calls: Call[] = [];
  const { respond, ...rest } = over;
  const deps: WebDeps = {
    readPage: () =>
      Promise.resolve({ title: "T", url: "https://x.test/", text: "內文" }),
    googleKey: () => Promise.resolve("k-123"),
    fetch: (url, init) => {
      calls.push({
        url: url as string,
        init: init ?? {},
      });
      return respond ? respond() : Promise.resolve(Response.json({}));
    },
    ...rest,
  };
  const run = async (tool: string, args: Record<string, string | boolean>) =>
    (await runTools(webTools(deps, true), [fauxToolCall(tool, args)]))[0]!;
  return { calls, run, deps };
}

const header = (call: Call | undefined) =>
  (call!.init.headers as Record<string, string>)["x-goog-api-key"];

const grounded = {
  candidates: [
    {
      content: { parts: [{ text: "最低工資是 " }, { text: "29,500 元。" }] },
      groundingMetadata: {
        groundingChunks: [
          { web: { title: "勞動部", uri: "https://a.test/1" } },
          { web: { title: "勞動部", uri: "https://a.test/1" } },
          { web: { title: "新聞", uri: "https://b.test/2" } },
          {},
        ],
      },
    },
  ],
};

describe("read_webpage", () => {
  it("returns title, url and text", async () => {
    const { run } = setup();
    expect(await run("read_webpage", { url: "https://x.test/" })).toEqual({
      text: "標題：T\n網址：https://x.test/\n\n內文",
      isError: false,
    });
  });

  it("refuses other schemes without loading", async () => {
    const readPage = vi.fn();
    const { run } = setup({ readPage });
    const r = await run("read_webpage", { url: "file:///C:/a.html" });
    expect(r).toEqual({
      text: "網址要以 http:// 或 https:// 開頭",
      isError: true,
    });
    expect(readPage).not.toHaveBeenCalled();
  });

  it("explains a failed load", async () => {
    const { run } = setup({
      readPage: () => Promise.reject(new Error("ERR_NAME_NOT_RESOLVED")),
    });
    expect(await run("read_webpage", { url: "https://x.test/" })).toEqual({
      text: "讀取網頁失敗：ERR_NAME_NOT_RESOLVED",
      isError: true,
    });
  });
});

describe("web_search sources", () => {
  const REDIRECT =
    "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbC";
  const withRedirects = (location: (url: string) => Promise<Response>) =>
    setup({
      fetch: (url, init) => {
        const u = url as string;
        if (u.startsWith("https://generativelanguage"))
          return Promise.resolve(
            Response.json({
              candidates: [
                {
                  content: { parts: [{ text: "答案" }] },
                  groundingMetadata: {
                    groundingChunks: [
                      { web: { title: "ey.gov.tw", uri: REDIRECT } },
                      { web: { title: "直接", uri: "https://c.test/3" } },
                    ],
                  },
                },
              ],
            }),
          );
        expect(init?.redirect).toBe("manual");
        return location(u);
      },
    });

  it("replaces Google's redirect links with the real page", async () => {
    const { run } = withRedirects(() =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "https://www.ey.gov.tw/Page/1" },
        }),
      ),
    );
    expect((await run("web_search", { query: "q" })).text).toBe(
      "答案\n\n來源：\n1. ey.gov.tw — https://www.ey.gov.tw/Page/1\n2. 直接 — https://c.test/3",
    );
  });

  it("keeps the redirect link when it cannot be resolved", async () => {
    const { run } = withRedirects(() => Promise.reject(new Error("offline")));
    expect((await run("web_search", { query: "q" })).text).toBe(
      `答案\n\n來源：\n1. ey.gov.tw — ${REDIRECT}\n2. 直接 — https://c.test/3`,
    );
  });
});

describe("web_search", () => {
  it("posts the query with grounding and lists unique sources", async () => {
    const { run, calls } = setup({
      respond: () => Promise.resolve(Response.json(grounded)),
    });
    const r = await run("web_search", { query: "最低工資" });
    expect(r.isError).toBe(false);
    expect(r.text).toBe(
      "最低工資是 29,500 元。\n\n來源：\n1. 勞動部 — https://a.test/1\n2. 新聞 — https://b.test/2",
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${SEARCH_MODEL}:generateContent`,
    );
    expect(SEARCH_MODEL).toBe("gemini-3.8-flash");
    expect(calls[0]!.init.method).toBe("POST");
    expect(header(calls[0])).toBe("k-123");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      contents: [{ role: "user", parts: [{ text: "最低工資" }] }],
      tools: [{ google_search: {} }],
    });
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("answers without a source list when there are none", async () => {
    const { run } = setup({
      respond: () =>
        Promise.resolve(
          Response.json({
            candidates: [{ content: { parts: [{ text: "好" }] } }],
          }),
        ),
    });
    expect((await run("web_search", { query: "q" })).text).toBe("好");
  });

  it("reads the key when called, not when built", async () => {
    let key: string | null = null;
    const { run, calls } = setup({
      googleKey: () => Promise.resolve(key),
      respond: () => Promise.resolve(Response.json(grounded)),
    });
    expect((await run("web_search", { query: "q" })).isError).toBe(true);
    expect(calls).toHaveLength(0);
    key = "late";
    expect((await run("web_search", { query: "q" })).isError).toBe(false);
    expect(header(calls[0])).toBe("late");
  });

  it("passes Google's error message on", async () => {
    const { run } = setup({
      respond: () =>
        Promise.resolve(
          Response.json(
            { error: { message: "API key not valid" } },
            { status: 400 },
          ),
        ),
    });
    expect(await run("web_search", { query: "q" })).toEqual({
      text: "搜尋失敗：400 API key not valid",
      isError: true,
    });
  });

  it("says when the quota is used up", async () => {
    const { run } = setup({
      respond: () =>
        Promise.resolve(
          Response.json({ error: { message: "quota" } }, { status: 429 }),
        ),
    });
    const r = await run("web_search", { query: "q" });
    expect(r.text).toBe("搜尋失敗：429 quota（用量已達上限）");
  });

  it("copes with an error body that is not JSON", async () => {
    const { run } = setup({
      respond: () => Promise.resolve(new Response("oops", { status: 500 })),
    });
    expect((await run("web_search", { query: "q" })).text).toBe(
      "搜尋失敗：500",
    );
  });

  it("says Google is unreachable on a network error", async () => {
    const { run } = setup({
      respond: () => Promise.reject(new TypeError("fetch failed")),
    });
    expect(await run("web_search", { query: "q" })).toEqual({
      text: "搜尋失敗：連不上 Google",
      isError: true,
    });
  });

  it("gives up after 30 seconds", async () => {
    vi.useFakeTimers();
    try {
      const { deps } = setup({
        fetch: (_u, init) =>
          new Promise((_res, rej) => {
            init!.signal!.addEventListener("abort", () =>
              rej(new DOMException("a", "AbortError")),
            );
          }),
      });
      const tool = webTools(deps, true).find((t) => t.name === "web_search")!;
      const p = tool.execute(
        "1",
        { query: "q" },
        undefined,
        undefined,
        undefined as never,
      );
      const assertion = expect(p).rejects.toThrow("搜尋失敗：逾時");
      await vi.advanceTimersByTimeAsync(30_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it("is offered only when asked for", () => {
    const { deps } = setup();
    expect(webTools(deps, true).map((t) => t.name)).toEqual([
      "read_webpage",
      "web_search",
    ]);
    expect(webTools(deps, false).map((t) => t.name)).toEqual(["read_webpage"]);
  });
});

describe("web tools: stopping and body timeouts", () => {
  const exec = (
    deps: WebDeps,
    name: string,
    args: Record<string, string>,
    signal?: AbortSignal,
  ) =>
    webTools(deps, true)
      .find((t) => t.name === name)!
      .execute("1", args, signal, undefined, undefined as never);

  it("says 逾時 when the timeout cuts the response body", async () => {
    const { run } = setup({
      respond: () =>
        Promise.resolve({
          ok: true,
          json: () => Promise.reject(new DOMException("a", "AbortError")),
        } as unknown as Response),
    });
    expect(await run("web_search", { query: "q" })).toEqual({
      text: "搜尋失敗：逾時",
      isError: true,
    });
  });

  it("aborts the fetch and answers 已停止 when stopped", async () => {
    const controller = new AbortController();
    const { deps } = setup({
      fetch: (_u, init) =>
        new Promise((_res, rej) => {
          init!.signal!.addEventListener("abort", () =>
            rej(new DOMException("a", "AbortError")),
          );
        }),
    });
    const p = exec(deps, "web_search", { query: "q" }, controller.signal);
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    await expect(p).rejects.toThrow("已停止");
  });

  it("passes the signal to readPage and answers 已停止 when stopped", async () => {
    const controller = new AbortController();
    let got: AbortSignal | undefined;
    const { deps } = setup({
      readPage: (_url, signal) => {
        got = signal;
        return new Promise((_res, rej) => {
          signal!.addEventListener("abort", () => rej(new Error("destroyed")));
        });
      },
    });
    const p = exec(
      deps,
      "read_webpage",
      { url: "https://x.test/" },
      controller.signal,
    );
    await new Promise((r) => setTimeout(r, 5));
    expect(got).toBe(controller.signal);
    controller.abort();
    await expect(p).rejects.toThrow("已停止");
  });
});

describe("realUrl", () => {
  const REDIRECT =
    "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbC";
  // A fetch that never answers but rejects when its signal aborts, like the real one.
  const hanging = ((_url: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const fail = () => reject(new DOMException("aborted", "AbortError"));
      if (init?.signal?.aborted) fail();
      init?.signal?.addEventListener("abort", fail);
    })) as typeof fetch;
  const deps = (): WebDeps => ({
    readPage: () => Promise.reject(new Error("unused")),
    googleKey: () => Promise.resolve("k"),
    fetch: hanging,
  });

  it("returns at once, keeping the link, when the outer signal aborts", async () => {
    const outer = new AbortController();
    const pending = realUrl(deps(), REDIRECT, outer.signal);
    outer.abort();
    expect(await pending).toBe(REDIRECT);
  });

  it("does not call out when already aborted", async () => {
    const outer = new AbortController();
    outer.abort();
    expect(await realUrl(deps(), REDIRECT, outer.signal)).toBe(REDIRECT);
  });
});
