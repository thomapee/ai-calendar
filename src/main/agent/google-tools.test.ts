import {
  googleToolsExtension,
  groundingCapture,
  isToolsRefusal,
  NO_SEARCH_NOTICE,
  supportsGoogleTools,
  withGoogleTools,
} from "./google-tools";

const payload = (over: Record<string, unknown> = {}) => ({
  model: "gemini-4-hydrogen",
  contents: [],
  config: {
    systemInstruction: "x",
    tools: [{ functionDeclarations: [{ name: "read_calendar" }] }],
    toolConfig: { functionCallingConfig: { mode: "AUTO" } },
  },
  ...over,
});

describe("supportsGoogleTools", () => {
  it.each([
    ["google", "gemini-3.8-flash", true],
    ["google", "gemini-4-hydrogen", true],
    ["google", "gemini-3-pro-preview", true],
    ["google", "gemini-12-x", true],
    ["google", "gemini-2.5-flash", false],
    ["google", "gemini-1.5-pro", false],
    ["google", "gemma-3-27b", false],
    ["anthropic", "gemini-4-hydrogen", false],
    ["openai", "gpt-5", false],
  ])("%s %s -> %s", (provider, model, expected) => {
    expect(supportsGoogleTools(provider, model)).toBe(expected);
  });
});

describe("withGoogleTools", () => {
  it("adds both built-in tools and the flag, keeping what was there", () => {
    const out = withGoogleTools(payload(), "google") as {
      config: {
        systemInstruction: string;
        tools: unknown[];
        toolConfig: Record<string, unknown>;
      };
    };
    expect(out.config.tools).toEqual([
      { functionDeclarations: [{ name: "read_calendar" }] },
      { googleSearch: {} },
      { urlContext: {} },
    ]);
    expect(out.config.toolConfig).toEqual({
      functionCallingConfig: { mode: "AUTO" },
      includeServerSideToolInvocations: true,
    });
    expect(out.config.systemInstruction).toBe("x");
  });

  it("works with no tools or toolConfig yet, and does not mutate the input", () => {
    const input = { model: "gemini-3.8-flash", contents: [], config: {} };
    const out = withGoogleTools(input, "google") as {
      config: { tools: unknown[]; toolConfig: unknown };
    };
    expect(out.config.tools).toEqual([
      { googleSearch: {} },
      { urlContext: {} },
    ]);
    expect(out.config.toolConfig).toEqual({
      includeServerSideToolInvocations: true,
    });
    expect(input.config).toEqual({});
  });

  it("does not add a tool twice", () => {
    const once = withGoogleTools(payload(), "google");
    const twice = withGoogleTools(once, "google") as {
      config: { tools: unknown[] };
    };
    expect(twice.config.tools).toHaveLength(3);
  });

  it.each([
    ["another provider", payload(), "anthropic"],
    ["an old Gemini", payload({ model: "gemini-2.5-flash" }), "google"],
    ["a payload of another shape", { messages: [] }, "google"],
    ["no payload", undefined, "google"],
  ])("leaves %s alone", (_name, input, provider) => {
    expect(withGoogleTools(input, provider)).toBeUndefined();
  });
});

describe("isToolsRefusal", () => {
  it.each([
    '{"error":{"code":400,"message":"Search Grounding is not supported for this API key. Enable billing.","status":"INVALID_ARGUMENT"}}',
    '{"error":{"code":403,"message":"google_search tool requires a billing account","status":"PERMISSION_DENIED"}}',
    "400 url_context tool is not enabled for this project",
    '{"error":{"code":400,"message":"Built-in tools are not available on the free tier","status":"INVALID_ARGUMENT"}}',
  ])("matches %s", (text) => {
    expect(isToolsRefusal(text)).toBe(true);
  });

  it.each([
    "429 quota exceeded for google_search grounding",
    "API key not valid. Please pass a valid API key. 400 INVALID_ARGUMENT",
    "fetch failed",
    "",
  ])("does not match %s", (text) => {
    expect(isToolsRefusal(text)).toBe(false);
  });
});

const chunk = (candidate: Record<string, unknown>) => ({
  candidates: [{ content: { parts: [{ text: "x" }] }, ...candidate }],
});

describe("groundingCapture", () => {
  it("is empty when nothing was grounded", () => {
    const c = groundingCapture();
    c.add(chunk({}));
    c.add({ usageMetadata: {} });
    c.add(null);
    expect(c.take()).toBeNull();
  });

  it("collects sources, queries, suggestions and url statuses from the chunks", () => {
    const c = groundingCapture();
    c.add(chunk({ content: { parts: [{ toolCall: { toolType: "X" } }] } }));
    c.add(
      chunk({
        groundingMetadata: {
          webSearchQueries: ["2027 台灣 最低工資"],
          groundingChunks: [
            { web: { uri: "https://g/redirect/1", title: "wikipedia.org" } },
            { web: { uri: "https://g/redirect/2", title: "1111.com.tw" } },
          ],
        },
        urlContextMetadata: {
          urlMetadata: [
            {
              retrievedUrl: "https://example.com/a",
              urlRetrievalStatus: "URL_RETRIEVAL_STATUS_SUCCESS",
            },
          ],
        },
      }),
    );
    c.add(
      chunk({
        groundingMetadata: {
          webSearchQueries: ["2027 台灣 最低工資", "最低工資 時薪"],
          groundingChunks: [
            { web: { uri: "https://g/redirect/1", title: "wikipedia.org" } },
            { web: { uri: "https://g/redirect/3" } },
          ],
          searchEntryPoint: { renderedContent: "<div>chips</div>" },
        },
      }),
    );
    c.add(
      chunk({
        groundingMetadata: { searchEntryPoint: { renderedContent: "" } },
      }),
    );
    expect(c.take()).toEqual({
      sources: [
        { title: "wikipedia.org", uri: "https://g/redirect/1" },
        { title: "1111.com.tw", uri: "https://g/redirect/2" },
        { title: "https://g/redirect/3", uri: "https://g/redirect/3" },
      ],
      queries: ["2027 台灣 最低工資", "最低工資 時薪"],
      suggestionsHtml: "<div>chips</div>",
      urls: [
        {
          url: "https://example.com/a",
          status: "URL_RETRIEVAL_STATUS_SUCCESS",
        },
      ],
    });
  });

  it("keeps only http(s) sources", () => {
    const c = groundingCapture();
    c.add(
      chunk({
        groundingMetadata: {
          groundingChunks: [
            { web: { uri: "javascript:alert(1)", title: "bad" } },
            { web: { uri: "https://ok.example/", title: "ok" } },
          ],
        },
      }),
    );
    expect(c.take()?.sources).toEqual([
      { title: "ok", uri: "https://ok.example/" },
    ]);
  });

  it("starts empty after take and reset", () => {
    const c = groundingCapture();
    c.add(chunk({ groundingMetadata: { webSearchQueries: ["q"] } }));
    expect(c.take()).not.toBeNull();
    expect(c.take()).toBeNull();
    c.add(chunk({ groundingMetadata: { webSearchQueries: ["q"] } }));
    c.reset();
    expect(c.take()).toBeNull();
  });
});

type Handler = (event: unknown) => unknown;
function load(options: Parameters<typeof googleToolsExtension>[0]) {
  const handlers = new Map<string, Handler>();
  const factory = googleToolsExtension(options);
  void factory({
    on: (name: string, h: Handler) => handlers.set(name, h),
  } as never);
  return (name: string, event: unknown) => handlers.get(name)?.(event);
}

const assistant = (over: Record<string, unknown> = {}) => ({
  role: "assistant",
  provider: "google",
  model: "gemini-4-hydrogen",
  content: [{ type: "text", text: "好" }],
  stopReason: "stop",
  ...over,
});

describe("googleToolsExtension", () => {
  const options = () => ({
    provider: "google",
    enabled: () => true,
    onRefused: vi.fn(),
  });

  it("adds the tools to a request while enabled", () => {
    const fire = load(options());
    expect(
      fire("before_provider_request", { payload: payload() }),
    ).toMatchObject({ config: { tools: expect.any(Array) as unknown } });
  });

  it("sends nothing extra when disabled or for another provider", () => {
    const off = load({ ...options(), enabled: () => false });
    expect(
      off("before_provider_request", { payload: payload() }),
    ).toBeUndefined();
    const other = load({ ...options(), provider: "anthropic" });
    expect(
      other("before_provider_request", { payload: payload() }),
    ).toBeUndefined();
  });

  it("attaches what the stream carried to the message that ends, once", () => {
    const fire = load(options());
    fire("before_provider_request", { payload: payload() });
    fire("provider_stream_event", {
      data: chunk({
        groundingMetadata: {
          groundingChunks: [{ web: { uri: "https://a.example/", title: "a" } }],
        },
      }),
    });
    const out = fire("message_end", { message: assistant() }) as {
      message: { grounding: { sources: unknown[] }; content: unknown };
    };
    expect(out.message.grounding.sources).toEqual([
      { title: "a", uri: "https://a.example/" },
    ]);
    expect(out.message.content).toEqual([{ type: "text", text: "好" }]);
    // The next message starts empty.
    expect(fire("message_end", { message: assistant() })).toBeUndefined();
  });

  it("each request starts with an empty buffer", () => {
    const fire = load(options());
    fire("provider_stream_event", {
      data: chunk({ groundingMetadata: { webSearchQueries: ["stale"] } }),
    });
    fire("before_provider_request", { payload: payload() });
    expect(fire("message_end", { message: assistant() })).toBeUndefined();
  });

  it("ignores user messages", () => {
    const fire = load(options());
    fire("provider_stream_event", {
      data: chunk({ groundingMetadata: { webSearchQueries: ["q"] } }),
    });
    expect(
      fire("message_end", { message: { role: "user", content: "hi" } }),
    ).toBeUndefined();
    expect(fire("message_end", { message: assistant() })).toBeDefined();
  });

  it("turns a refusal into a notice, makes Pi retry, and reports it once", () => {
    const o = options();
    const fire = load(o);
    const out = fire("message_end", {
      message: assistant({
        stopReason: "error",
        errorMessage:
          '{"error":{"code":400,"message":"google_search is not supported, enable billing","status":"INVALID_ARGUMENT"}}',
      }),
    }) as { message: { errorMessage: string; notice: string } };
    expect(out.message.notice).toBe(NO_SEARCH_NOTICE);
    expect(out.message.errorMessage).toMatch(/service unavailable/i);
    expect(o.onRefused).toHaveBeenCalledTimes(1);
  });

  it("leaves other errors alone", () => {
    const o = options();
    const fire = load(o);
    expect(
      fire("message_end", {
        message: assistant({
          stopReason: "error",
          errorMessage: "fetch failed",
        }),
      }),
    ).toBeUndefined();
    expect(o.onRefused).not.toHaveBeenCalled();
  });

  it("does not treat a refusal as one when the tools were off", () => {
    const o = { ...options(), enabled: () => false };
    const fire = load(o);
    expect(
      fire("message_end", {
        message: assistant({
          stopReason: "error",
          errorMessage: "400 google_search is not supported",
        }),
      }),
    ).toBeUndefined();
  });
});
