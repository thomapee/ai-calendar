import {
  googleToolsExtension,
  groundingCapture,
  NO_SEARCH_NOTICE,
  SEARCH_LIMITED_NOTICE,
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
    ["google", "gemini-flash-latest", true],
    ["google", "gemini-flash-lite-latest", true],
    ["google", "gemini-pro-latest", true],
    ["google", "gemini-latest-x", false],
    ["anthropic", "gemini-pro-latest", false],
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

  it("collects sources and Google's search suggestions from the chunks", () => {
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
      suggestionsHtml: "<div>chips</div>",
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
    const one = {
      groundingMetadata: {
        groundingChunks: [{ web: { uri: "https://a.example/", title: "a" } }],
      },
    };
    c.add(chunk(one));
    expect(c.take()).not.toBeNull();
    expect(c.take()).toBeNull();
    c.add(chunk(one));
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
    isTransient: () => false,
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
      data: chunk({
        groundingMetadata: {
          searchEntryPoint: { renderedContent: "<b>stale</b>" },
        },
      }),
    });
    fire("before_provider_request", { payload: payload() });
    expect(fire("message_end", { message: assistant() })).toBeUndefined();
  });

  it("ignores user messages", () => {
    const fire = load(options());
    fire("before_provider_request", { payload: payload() });
    fire("provider_stream_event", {
      data: chunk({
        groundingMetadata: {
          searchEntryPoint: { renderedContent: "<b>q</b>" },
        },
      }),
    });
    expect(
      fire("message_end", { message: { role: "user", content: "hi" } }),
    ).toBeUndefined();
    expect(fire("message_end", { message: assistant() })).toBeDefined();
  });

  describe("when a request that carried the tools fails", () => {
    const failed = (errorMessage = "429 limit: 0") =>
      assistant({ stopReason: "error", errorMessage });
    /** A load whose request has carried the tools, as the next message_end sees it. */
    const sent = (over: Partial<ReturnType<typeof options>> = {}) => {
      const o = { ...options(), ...over };
      const fire = load(o);
      fire("before_provider_request", { payload: payload() });
      return { o, fire };
    };

    it("makes Pi retry, keeps the original error on the message, and sends the retry without the tools", () => {
      const { o, fire } = sent();
      const out = fire("message_end", { message: failed("400 nope") }) as {
        message: { errorMessage: string; originalError: string };
      };
      expect(out.message.errorMessage).toMatch(/service unavailable/i);
      expect(out.message.originalError).toBe("400 nope");
      expect(o.onRefused).not.toHaveBeenCalled();
      expect(
        fire("before_provider_request", { payload: payload() }),
      ).toBeUndefined();
    });

    it("when the retry succeeds: marks the key refused once and adds the notice", () => {
      const { o, fire } = sent();
      fire("message_end", { message: failed("403 forbidden") });
      fire("before_provider_request", { payload: payload() });
      const out = fire("message_end", { message: assistant() }) as {
        message: { notice: string };
      };
      expect(out.message.notice).toBe(NO_SEARCH_NOTICE);
      expect(o.onRefused).toHaveBeenCalledTimes(1);
      expect(fire("message_end", { message: assistant() })).toBeUndefined();
    });

    it("after Google's rate limit (429, quota and billing words): the retry gets a notice, the key keeps the tools", () => {
      const { o, fire } = sent();
      fire("message_end", {
        message: failed(
          '429: {"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details.","status":"RESOURCE_EXHAUSTED"}}',
        ),
      });
      fire("before_provider_request", { payload: payload() });
      const out = fire("message_end", { message: assistant() }) as {
        message: { notice: string };
      };
      expect(out.message.notice).toBe(SEARCH_LIMITED_NOTICE);
      expect(o.onRefused).not.toHaveBeenCalled();
      expect(
        fire("before_provider_request", { payload: payload() }),
      ).toMatchObject({ config: { tools: expect.any(Array) as unknown } });
    });

    it("when the retry fails too: gives back the original error, leaves the key alone and turns the tools on again", () => {
      const { o, fire } = sent();
      fire("message_end", { message: failed("400 nope") });
      fire("before_provider_request", { payload: payload() });
      const out = fire("message_end", { message: failed("boom") }) as {
        message: { errorMessage: string; notice?: string };
      };
      expect(out.message.errorMessage).toBe("400 nope");
      expect(out.message.notice).toBeUndefined();
      expect(o.onRefused).not.toHaveBeenCalled();
      expect(
        fire("before_provider_request", { payload: payload() }),
      ).toMatchObject({ config: { tools: expect.any(Array) as unknown } });
    });

    it("a retry Pi never made (a new run starts) does not count: tools back on, no notice", () => {
      const { o, fire } = sent();
      fire("message_end", { message: failed() });
      fire("before_agent_start", {});
      expect(
        fire("before_provider_request", { payload: payload() }),
      ).toMatchObject({ config: { tools: expect.any(Array) as unknown } });
      expect(fire("message_end", { message: assistant() })).toBeUndefined();
      expect(o.onRefused).not.toHaveBeenCalled();
    });

    it("an aborted retry is neither a refusal nor a failure to report", () => {
      const { o, fire } = sent();
      fire("message_end", { message: failed() });
      fire("before_provider_request", { payload: payload() });
      expect(
        fire("message_end", { message: assistant({ stopReason: "aborted" }) }),
      ).toBeUndefined();
      expect(o.onRefused).not.toHaveBeenCalled();
    });

    it("leaves an error Pi retries by itself alone", () => {
      const { o, fire } = sent({ isTransient: () => true });
      expect(
        fire("message_end", { message: failed("503 unavailable") }),
      ).toBeUndefined();
      expect(
        fire("before_provider_request", { payload: payload() }),
      ).toMatchObject({ config: { tools: expect.any(Array) as unknown } });
      expect(o.onRefused).not.toHaveBeenCalled();
    });

    it("leaves a refused key, a server error and a network failure alone: no second request", () => {
      for (const error of [
        '400: {"error":{"code":400,"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}',
        "401 unauthorized",
        "500 internal",
        "fetch failed",
      ]) {
        const { o, fire } = sent();
        expect(fire("message_end", { message: failed(error) })).toBeUndefined();
        expect(o.onRefused).not.toHaveBeenCalled();
      }
    });

    it("does nothing when the request did not carry the tools", () => {
      const off = load({ ...options(), enabled: () => false });
      off("before_provider_request", { payload: payload() });
      expect(off("message_end", { message: failed() })).toBeUndefined();
      const other = load({ ...options(), provider: "anthropic" });
      other("before_provider_request", { payload: payload() });
      expect(other("message_end", { message: failed() })).toBeUndefined();
      expect(
        other("before_provider_request", { payload: payload() }),
      ).toBeUndefined();
    });
  });
});
