import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { piEnvironment } from "./pi";
import {
  createClassifier,
  GOOGLE_ROUTING,
  isAuto,
  parseChoice,
  route,
  type Classify,
} from "./router";
import { fakeModel } from "./test-faux";

const base = {
  history: [],
  message: "明天晚上七點到十點打工",
  strong: "gemini-4-hydrogen",
  hasAttachments: false,
};

describe("isAuto", () => {
  it("is on for Google's auto model only", () => {
    const r = GOOGLE_ROUTING;
    expect(isAuto({ provider: "google", model: "auto" }, r)).toBe(true);
    expect(isAuto({ provider: "google", model: "gemini-4-hydrogen" }, r)).toBe(
      false,
    );
    expect(isAuto({ provider: "anthropic", model: "auto" }, r)).toBe(false);
  });
});

describe("parseChoice", () => {
  it("reads exactly the two answers", () => {
    expect(parseChoice('{"model_choice":"simple"}')).toBe("simple");
    expect(parseChoice(' {"model_choice": "complex"} ')).toBe("complex");
  });

  it.each([
    "simple",
    '{"model_choice":"hard"}',
    '{"model_choice":"simple","extra":1}',
    '```json\n{"model_choice":"simple"}\n```',
    "[]",
    "",
  ])("refuses %j", (text) => {
    expect(() => parseChoice(text)).toThrow();
  });
});

describe("route", () => {
  const simple: Classify = () => Promise.resolve({ choice: "simple" });

  it("takes the classifier's word", async () => {
    const r = await route(simple, {
      ...base,
      currentModel: "gemini-3.5-flash-lite",
    });
    expect(r.choice).toBe("simple");
  });

  it("does not ask while the strong model is in use", async () => {
    const classify = vi.fn(simple);
    const r = await route(classify, { ...base, currentModel: base.strong });
    expect(r.choice).toBe("complex");
    expect(classify).not.toHaveBeenCalled();
  });

  it("counts attachments as complex without asking", async () => {
    const classify = vi.fn(simple);
    const r = await route(classify, {
      ...base,
      currentModel: undefined,
      hasAttachments: true,
    });
    expect(r.choice).toBe("complex");
    expect(classify).not.toHaveBeenCalled();
  });

  it("means complex when the classifier fails or is too slow", async () => {
    const fail: Classify = () => Promise.reject(new Error("boom"));
    expect(
      (await route(fail, { ...base, currentModel: undefined })).choice,
    ).toBe("complex");
    const slow: Classify = () => new Promise(() => undefined);
    const r = await route(slow, {
      ...base,
      currentModel: undefined,
      timeoutMs: 20,
    });
    expect(r.choice).toBe("complex");
  });
});

describe("createClassifier", () => {
  async function runtimeWith(reply: string) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "router-"));
    piEnvironment(path.join(dir, "pi"));
    const fake = await fakeModel(path.join(dir, "pi"), {
      models: ["faux-cheap"],
    });
    let sent = "";
    fake.respond([
      (context) => {
        sent = JSON.stringify(context.messages);
        return fauxAssistantMessage(reply);
      },
    ]);
    const routing = {
      ...GOOGLE_ROUTING,
      provider: "faux",
      cheap: "faux-cheap",
    };
    return {
      classify: createClassifier(fake.runtime, routing),
      sent: () => sent,
    };
  }

  it("sends the history and the message and parses the answer", async () => {
    const { classify, sent } = await runtimeWith('{"model_choice":"simple"}');
    const r = await classify(
      { history: ["學生：嗨"], message: "打工" },
      new AbortController().signal,
    );
    expect(r.choice).toBe("simple");
    expect(r.usage).toBeDefined();
    expect(sent()).toContain("學生：嗨");
    expect(sent()).toContain("打工");
  });

  it("means complex, still counting its cost, on an answer that is not the JSON", async () => {
    const { classify } = await runtimeWith("簡單");
    const r = await classify(
      { history: [], message: "x" },
      new AbortController().signal,
    );
    expect(r.choice).toBe("complex");
    expect(r.usage).toBeDefined();
  });
});

describe("route: time out, Stop and the cost", () => {
  const usage = {
    input: 5,
    output: 5,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 10,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
  };

  it("still counts the cost of an answer that comes in just after the time limit", async () => {
    const late: Classify = () =>
      new Promise((resolve) =>
        setTimeout(() => resolve({ choice: "simple", usage }), 40),
      );
    const r = await route(late, {
      ...base,
      currentModel: undefined,
      timeoutMs: 10,
    });
    expect(r).toEqual({ choice: "complex", usage });
  });

  it("skips the cost when it is not known after a time out", async () => {
    const never: Classify = () => new Promise(() => undefined);
    const r = await route(never, {
      ...base,
      currentModel: undefined,
      timeoutMs: 10,
      graceMs: 10,
    });
    expect(r).toEqual({ choice: "complex" });
  });

  it("aborts the classifier's signal when Stop is pressed, and means complex", async () => {
    const stop = new AbortController();
    let seen: AbortSignal | undefined;
    const classify: Classify = (_input, signal) => {
      seen = signal;
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    };
    const pending = route(classify, {
      ...base,
      currentModel: undefined,
      signal: stop.signal,
    });
    stop.abort();
    expect((await pending).choice).toBe("complex");
    expect(seen?.aborted).toBe(true);
  });

  it("does not ask at all when Stop was already pressed", async () => {
    const stop = new AbortController();
    stop.abort();
    const classify = vi.fn<Classify>();
    await route(classify, {
      ...base,
      currentModel: undefined,
      signal: stop.signal,
    });
    expect(classify).not.toHaveBeenCalled();
  });
});

describe("createClassifier on an aborted call", () => {
  it("returns complex with the usage of what was spent", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "router-"));
    piEnvironment(path.join(dir, "pi"));
    const fake = await fakeModel(path.join(dir, "pi"), {
      models: ["faux-cheap"],
    });
    fake.respond([
      fauxAssistantMessage("", { stopReason: "aborted", errorMessage: "x" }),
    ]);
    const classify = createClassifier(fake.runtime, {
      ...GOOGLE_ROUTING,
      provider: "faux",
      cheap: "faux-cheap",
    });
    const r = await classify(
      { history: [], message: "x" },
      new AbortController().signal,
    );
    expect(r.choice).toBe("complex");
    expect(r.usage).toBeDefined();
  });
});
