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
