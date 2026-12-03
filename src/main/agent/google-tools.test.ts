import {
  googleToolsExtension,
  groundingCapture,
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

describe("withGoogleTools", () => {
  it("adds both built-in tools and the flag, keeping what was there", () => {
    const out = withGoogleTools(payload()) as {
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
    const input = { model: "gemini-4-neon", contents: [], config: {} };
    const out = withGoogleTools(input) as {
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
    const once = withGoogleTools(payload());
    const twice = withGoogleTools(once) as {
      config: { tools: unknown[] };
    };
    expect(twice.config.tools).toHaveLength(3);
  });

  it.each([
    ["a payload of another shape", { messages: [] }],
    ["no payload", undefined],
  ])("leaves %s alone", (_name, input) => {
    expect(withGoogleTools(input)).toBeUndefined();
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
function load() {
  const handlers = new Map<string, Handler>();
  void googleToolsExtension()({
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

const grounded = chunk({
  groundingMetadata: {
    groundingChunks: [{ web: { uri: "https://a.example/", title: "a" } }],
  },
});

describe("googleToolsExtension", () => {
  it("adds the tools to every Google request", () => {
    const fire = load();
    expect(
      fire("before_provider_request", { payload: payload() }),
    ).toMatchObject({ config: { tools: expect.any(Array) as unknown } });
  });

  it("attaches what the stream carried to the message that ends, once", () => {
    const fire = load();
    fire("before_provider_request", { payload: payload() });
    fire("provider_stream_event", { data: grounded });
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
    const fire = load();
    fire("provider_stream_event", { data: grounded });
    fire("before_provider_request", { payload: payload() });
    expect(fire("message_end", { message: assistant() })).toBeUndefined();
  });

  it("ignores user messages", () => {
    const fire = load();
    fire("before_provider_request", { payload: payload() });
    fire("provider_stream_event", { data: grounded });
    expect(
      fire("message_end", { message: { role: "user", content: "hi" } }),
    ).toBeUndefined();
    expect(fire("message_end", { message: assistant() })).toBeDefined();
  });

  it("adds no sources to a failed message, and drops them", () => {
    const fire = load();
    fire("before_provider_request", { payload: payload() });
    fire("provider_stream_event", { data: grounded });
    expect(
      fire("message_end", {
        message: assistant({ stopReason: "error", errorMessage: "500" }),
      }),
    ).toBeUndefined();
    expect(fire("message_end", { message: assistant() })).toBeUndefined();
  });
});
