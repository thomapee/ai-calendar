import {
  fauxAssistantMessage,
  fauxToolCall,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai/providers/faux";
import { existsSync } from "node:fs";
import { appendFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setWorkspaceRoot } from "../actions";
import { openTempStore } from "../actions/test-helpers";
import { NO_DISK } from "../courses";
import type * as PiModule from "./pi";
import { createAgent } from "./agent";

// Records the context window each overflow check is given.
const windows = vi.hoisted(() => [] as number[]);
vi.mock("./pi", async (original) => {
  const real = await original<typeof PiModule>();
  return {
    ...real,
    loadTransientCheck: async () => {
      const check = await real.loadTransientCheck();
      return (message: unknown, window: number) => {
        windows.push(window);
        return check(message, window);
      };
    },
  };
});
import { createKeys, type Cipher } from "./keys";
import { piEnvironment } from "./pi";
import { hasBundledPython } from "./python";
import type { Classify, Routing } from "./router";
import { fakeModel } from "./test-faux";

const cipher: Cipher = {
  available: () => Promise.resolve(true),
  encrypt: (s) => Promise.resolve(Buffer.from(s)),
  decrypt: (b) => Promise.resolve(b.toString()),
};

const routing: Routing = {
  provider: "faux",
  strong: "faux-strong",
  cheap: "faux-cheap",
  cheapThinking: "low",
};

const usage = (total: number) => ({
  input: 10,
  output: 5,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 15,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total },
});

/** An agent in automatic mode on a faux provider with a strong and a cheap model. */
async function setup(
  classify: Classify,
  options: {
    model?: string;
    tokensPerSecond?: number;
    python?: boolean;
    search?: boolean;
  } = {},
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "router-agent-"));
  piEnvironment(path.join(dir, "pi"));
  const store = await openTempStore();
  await setWorkspaceRoot(store, path.join(dir, "ws"));
  await store.change("test model", (d) => {
    d.settings.ai = {
      ...d.settings.ai,
      provider: "faux",
      model: options.model ?? "auto",
      thinking: "high",
    };
  });
  const keys = createKeys(path.join(dir, "keys.json"), cipher);
  await keys.set("faux", "test-key");
  const fake = await fakeModel(path.join(dir, "pi"), {
    models: ["faux-strong", "faux-cheap"],
    tokensPerSecond: options.tokensPerSecond,
  });
  const judged: string[] = [];
  const agent = createAgent({
    agentDir: path.join(dir, "pi"),
    conversationsDir: path.join(dir, "conversations"),
    store,
    defaultRoot: path.join(dir, "default"),
    disk: { ...NO_DISK, defaultRoot: path.join(dir, "default") },
    keys,
    runtime: () => Promise.resolve(fake.runtime),
    emit: () => undefined,
    hasPython: options.python === true,
    pythonDir: path.resolve("build", "python"),
    resourcesDir: path.resolve("resources"),
    browser: { printToPdf: () => Promise.resolve() },
    trashItem: () => Promise.resolve(),
    supportsSearch: (_provider, model) => {
      judged.push(model);
      return options.search === true;
    },
    thumbnail: () => null,
    openPath: () => Promise.resolve(""),
    reveal: () => undefined,
    loadImages: () => Promise.resolve([]),
    liveInterval: 0,
    routing,
    classify,
  });
  /** Models of the calls the faux provider got, with the thinking level asked for. */
  const calls: { model: string; reasoning: unknown }[] = [];
  const answer: FauxResponseFactory = (_c, o, _s, model) => {
    calls.push({ model: model.id, reasoning: o?.reasoning });
    return fauxAssistantMessage("好");
  };
  const settled = async () => {
    await vi.waitFor(
      async () => {
        if ((await agent.view()).running) throw new Error("running");
      },
      { timeout: 5000, interval: 10 },
    );
    return agent.view();
  };
  const say = async (text: string, files: string[] = []) => {
    fake.respond([answer]);
    await agent.send(text, {}, files);
    return settled();
  };
  return { agent, fake, calls, say, settled, answer, judged, store };
}

const answers =
  (...choices: ("simple" | "complex")[]): Classify =>
  () =>
    Promise.resolve({ choice: choices.shift() ?? "complex" });

describe.skipIf(!hasBundledPython(path.resolve("build", "python"), existsSync))(
  "summarize_files in a conversation",
  () => {
    it("asks the cheap model once, without tools, counts its cost, and returns the answer", async () => {
      const s = await setup(answers("complex"), {
        python: true,
      });
      const file = path.join(os.tmpdir(), "router-教材.txt");
      await writeFile(file, "導數是變化率");
      const summary = fauxAssistantMessage("教材：導數是變化率。");
      const seen: { model: string; tools: number }[] = [];
      s.fake.respond([
        fauxAssistantMessage(
          [
            fauxToolCall("summarize_files", {
              paths: [file],
              question: "重點？",
            }),
          ],
          { stopReason: "toolUse" },
        ),
        (context, _o, _s, model) => {
          const tools = new Set<string>();
          for (const m of context.messages)
            if (m.role === "system")
              for (const t of m.toolsAdded ?? []) tools.add(t.name);
          seen.push({ model: model.id, tools: tools.size });
          return summary;
        },
        s.answer,
      ]);
      await s.agent.send("整理教材", {}, []);
      const view = await s.settled();
      expect(seen).toEqual([{ model: "faux-cheap", tools: 0 }]);
      const tool = view.items
        .flatMap((i) => (i.role === "assistant" ? i.parts : []))
        .find((p) => p.type === "tool");
      expect(tool).toMatchObject({
        step: { tool: "summarize_files", status: "done" },
      });
      expect(JSON.stringify(view.items)).toContain("導數是變化率。");
      // The summary call is a usage entry of the file, and the total counts it.
      const lines = (await readFile(s.agent.file()!, "utf8"))
        .split("\n")
        .filter(Boolean)
        .map(
          (l) =>
            JSON.parse(l) as {
              type: string;
              kind?: string;
              model?: string;
              usage?: { totalTokens: number };
            },
        );
      const usage = lines.find((l) => l.type === "usage");
      expect(usage).toMatchObject({
        kind: "summarize_files",
        model: "faux-cheap",
      });
      // The faux provider charges nothing; that a usage entry is added to the cost is
      // checked with the classifier above.
      expect(usage!.usage?.totalTokens).toBeGreaterThan(0);
      const id = view.conversationId!;
      await s.agent.newConversation();
      await s.agent.open(id);
      expect((await s.agent.view()).costUsd).toBeCloseTo(view.costUsd, 6);
    });
  },
);

describe("automatic model", () => {
  it("stays on the cheap model, with low thinking, while messages are simple", async () => {
    const classify = vi.fn(answers("simple", "simple"));
    const s = await setup(classify);
    await s.say("明天打工");
    await s.say("改成七點");
    expect(s.calls.map((c) => c.model)).toEqual(["faux-cheap", "faux-cheap"]);
    expect(s.calls[0]!.reasoning).toBe("low");
    expect(classify).toHaveBeenCalledTimes(2);
  });

  it("switches to the strong model with the student's thinking on the first complex message, and stays, also after reopening", async () => {
    const classify = vi.fn(answers("simple", "complex"));
    const s = await setup(classify);
    await s.say("明天打工");
    await s.say("讀教材做簡報");
    await s.say("再加一頁");
    expect(s.calls.map((c) => c.model)).toEqual([
      "faux-cheap",
      "faux-strong",
      "faux-strong",
    ]);
    expect(s.calls[1]!.reasoning).toBe("high");
    expect(classify).toHaveBeenCalledTimes(2);

    const id = (await s.agent.view()).conversationId!;
    await s.agent.newConversation();
    await s.agent.open(id);
    await s.say("好了嗎");
    expect(s.calls.at(-1)!.model).toBe("faux-strong");
    expect(classify).toHaveBeenCalledTimes(2);
  });

  it("starts a reopened conversation that was still cheap on the cheap model", async () => {
    const classify = vi.fn(answers("simple", "simple"));
    const s = await setup(classify);
    await s.say("明天打工");
    const id = (await s.agent.view()).conversationId!;
    await s.agent.newConversation();
    await s.agent.open(id);
    await s.say("改成七點");
    expect(s.calls.map((c) => c.model)).toEqual(["faux-cheap", "faux-cheap"]);
    expect(classify).toHaveBeenCalledTimes(2);
  });

  it("judges Google's search tools by a real model id, never auto", async () => {
    const s = await setup(answers("simple"));
    await s.say("明天打工");
    expect(s.judged.length).toBeGreaterThan(0);
    expect(s.judged).not.toContain("auto");
  });

  it("uses the strong model when the classifier fails", async () => {
    const s = await setup(() => Promise.reject(new Error("boom")));
    await s.say("明天打工");
    expect(s.calls[0]!.model).toBe("faux-strong");
  });

  it("counts attachments as complex without asking", async () => {
    const classify = vi.fn(answers("simple"));
    const s = await setup(classify);
    const file = path.join(os.tmpdir(), "router-題目.pdf");
    await writeFile(file, "x");
    await s.say("看一下", [file]);
    expect(s.calls[0]!.model).toBe("faux-strong");
    expect(classify).not.toHaveBeenCalled();
  });

  it("does not classify a message that steers a running turn", async () => {
    const classify = vi.fn(answers("simple", "complex"));
    const s = await setup(classify, { tokensPerSecond: 50 });
    s.fake.respond([
      fauxAssistantMessage([fauxToolCall("ls", { path: "." })], {
        stopReason: "toolUse",
      }),
      s.answer,
    ]);
    await s.agent.send("整理");
    await s.agent.send("用表格");
    await s.settled();
    expect(classify).toHaveBeenCalledTimes(1);
  });

  it("classifies an edited message as a new one", async () => {
    const classify = vi.fn(answers("simple", "complex"));
    const s = await setup(classify);
    const view = await s.say("明天打工");
    const first = view.items.find((i) => i.role === "user")!;
    s.fake.respond([s.answer]);
    await s.agent.edit(first.id, "做一份簡報");
    await s.settled();
    expect(classify).toHaveBeenCalledTimes(2);
    expect(s.calls.map((c) => c.model)).toEqual(["faux-cheap", "faux-strong"]);
  });

  it("leaves a hand-picked model alone and never classifies", async () => {
    const classify = vi.fn(answers("simple"));
    const s = await setup(classify, { model: "faux-cheap" });
    await s.say("明天打工");
    expect(s.calls[0]!.model).toBe("faux-cheap");
    expect(s.calls[0]!.reasoning).toBe("high");
    expect(classify).not.toHaveBeenCalled();
  });

  it("counts the classifier's cost in the conversation, and keeps it after reopening", async () => {
    const classify: Classify = () =>
      Promise.resolve({ choice: "simple", usage: usage(0.25) });
    const s = await setup(classify);
    const view = await s.say("明天打工");
    expect(view.costUsd).toBeCloseTo(0.25, 6);
    const id = view.conversationId!;
    await s.agent.newConversation();
    await s.agent.open(id);
    expect((await s.agent.view()).costUsd).toBeCloseTo(0.25, 6);
  });

  it("keeps the edit's versions as siblings and the cost out of the shown messages", async () => {
    const classify: Classify = () =>
      Promise.resolve({ choice: "simple", usage: usage(0.1) });
    const s = await setup(classify);
    const view = await s.say("明天打工");
    const first = view.items.find((i) => i.role === "user")!;
    s.fake.respond([s.answer]);
    await s.agent.edit(first.id, "後天打工");
    const after = await s.settled();
    const user = after.items.find((i) => i.role === "user")!;
    expect(user).toMatchObject({ branch: { count: 2 } });
    expect(after.costUsd).toBeCloseTo(0.2, 6);
    expect(after.items.map((i) => i.role)).toEqual(["user", "assistant"]);
  });

  it("keeps the versions of an edited message when the edit switches the model", async () => {
    const s = await setup(answers("simple", "complex"));
    const view = await s.say("明天打工");
    s.fake.respond([s.answer]);
    await s.agent.edit(view.items[0]!.id, "讀教材做簡報");
    const after = await s.settled();
    expect(s.calls.map((c) => c.model)).toEqual(["faux-cheap", "faux-strong"]);
    expect(after.items[0]).toMatchObject({ branch: { index: 1, count: 2 } });
  });

  it("keeps the versions when only the thinking level changed before the edit", async () => {
    const s = await setup(answers("complex"));
    const view = await s.say("讀教材做簡報");
    await s.store.change("thinking", (d) => {
      d.settings.ai = { ...d.settings.ai, thinking: "low" };
    });
    s.fake.respond([s.answer]);
    await s.agent.edit(view.items[0]!.id, "讀教材做表格");
    const after = await s.settled();
    expect(s.calls.map((c) => c.reasoning)).toEqual(["high", "low"]);
    expect(after.items[0]).toMatchObject({ branch: { index: 1, count: 2 } });
  });

  it("shows the whole branch again when the file ends with a usage entry", async () => {
    const s = await setup(answers("complex", "complex", "complex"));
    const first = await s.say("明天打工");
    s.fake.respond([s.answer]);
    await s.agent.edit(first.items[0]!.id, "後天打工");
    const edited = await s.settled();
    const [oldId, newId] = (edited.items[0] as { branch: { ids: string[] } })
      .branch.ids as [string, string];
    const file = s.agent.file()!;
    const lines = (await readFile(file, "utf8")).split("\n").filter(Boolean);
    const last = JSON.parse(lines.at(-1)!) as { id: string };
    const usageEntry = {
      type: "usage",
      id: "fedcba98",
      parentId: last.id,
      timestamp: new Date().toISOString(),
      kind: "summarize_files",
      provider: "faux",
      model: "faux-cheap",
      usage: usage(0.1),
    };
    await appendFile(file, JSON.stringify(usageEntry) + "\n");

    await s.agent.newConversation();
    await s.agent.open(edited.conversationId!);
    const more = await s.say("再一句");
    expect(more.items.map((i) => i.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
    expect(more.items[0]).toMatchObject({ branch: { count: 2 } });

    await s.agent.showBranch(oldId);
    const old = await s.agent.view();
    expect(old.items.map((i) => i.role)).toEqual(["user", "assistant"]);
    expect(old.items[0]).toMatchObject({ text: "明天打工" });
    await s.agent.showBranch(newId);
    const again = await s.agent.view();
    expect(again.items.map((i) => i.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
  });

  it("gives the overflow check the window of the model in use, not of auto", async () => {
    windows.length = 0;
    const s = await setup(answers("complex"), { search: true });
    const google = { model: "gemini-4-x", contents: [], config: {} };
    s.fake.respond([
      async () => {
        await s.agent.beforeRequest(google);
        return fauxAssistantMessage([], {
          stopReason: "error",
          errorMessage: "something else broke",
        });
      },
      s.answer,
    ]);
    await s.agent.send("今天天氣");
    await vi.waitFor(() => expect(windows.length).toBeGreaterThan(0), {
      timeout: 5000,
    });
    const real = s.fake.runtime.getModel("faux", "faux-strong")!;
    expect(windows[0]).toBe(real.contextWindow);
    expect(windows[0]).toBeGreaterThan(0);
    await s.agent.stop();
  });

  it("ties the classifier to Stop: no model call, and its signal is aborted", async () => {
    let signal: AbortSignal | undefined;
    const classify: Classify = (_input, sig) => {
      signal = sig;
      return new Promise((_, reject) =>
        sig.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    };
    const s = await setup(classify);
    s.fake.respond([s.answer]);
    const sending = s.agent.send("明天打工");
    await vi.waitFor(() => expect(signal).toBeDefined(), { timeout: 3000 });
    await s.agent.stop();
    await vi.waitFor(() => expect(signal!.aborted).toBe(true), {
      timeout: 1000,
    });
    await sending;
    await s.settled();
    expect(s.calls).toEqual([]);
  });
});
