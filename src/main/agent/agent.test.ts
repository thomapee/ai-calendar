import {
  fauxAssistantMessage,
  fauxToolCall,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai/providers/faux";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentEvent, ChatItem } from "../../shared/agent";
import { addAssignment, addCourse, updateAiSettings } from "../actions";
import { openTempStore } from "../actions/test-helpers";
import { setWorkspaceRoot } from "../actions";
import { NO_DISK } from "../courses";
import type { Store } from "../store";
import { createAgent, type Agent } from "./agent";
import { createKeys, type Cipher } from "./keys";
import { piEnvironment } from "./pi";
import { fakeModel, type FakeModel } from "./test-faux";

const cipher: Cipher = {
  available: () => Promise.resolve(true),
  encrypt: (s) => Promise.resolve(Buffer.from(s)),
  decrypt: (b) => Promise.resolve(b.toString()),
};

type Setup = {
  agent: Agent;
  fake: FakeModel;
  events: AgentEvent[];
  make: () => Agent;
  root: string;
  store: Store;
  keys: ReturnType<typeof createKeys>;
  setNow: (d: Date) => void;
};

async function setup(
  options: {
    tokensPerSecond?: number;
    key?: boolean;
    hasPython?: boolean;
    /** Treat the test model like a Gemini 3+ on Google: the built-in tools are on. */
    search?: boolean;
  } = {},
): Promise<Setup> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-"));
  piEnvironment(path.join(dir, "pi"));
  const root = path.join(dir, "ws");
  const store = await openTempStore();
  await setWorkspaceRoot(store, root);
  // The test provider is not one a student can pick, so it goes in past the settings action.
  await store.change("test model", (d) => {
    d.settings.ai = { ...d.settings.ai, provider: "faux", model: "faux-1" };
  });
  const keys = createKeys(path.join(dir, "keys.json"), cipher);
  if (options.key !== false) await keys.set("faux", "test-key");
  const fake = await fakeModel(path.join(dir, "pi"), options);
  const events: AgentEvent[] = [];
  let clock = new Date(2026, 10, 22, 15, 30);
  const make = () =>
    createAgent({
      agentDir: path.join(dir, "pi"),
      conversationsDir: path.join(dir, "conversations"),
      store,
      defaultRoot: path.join(dir, "default"),
      disk: { ...NO_DISK, defaultRoot: path.join(dir, "default") },
      keys,
      runtime: () => Promise.resolve(fake.runtime),
      emit: (e) => events.push(e),
      hasPython: options.hasPython ?? true,
      browser: { printToPdf: () => Promise.resolve() },
      supportsSearch: () => options.search === true,
      liveInterval: 0,
      now: () => clock,
    });
  const setNow = (d: Date) => {
    clock = d;
  };
  return { agent: make(), fake, events, make, root, store, keys, setNow };
}

async function settled(agent: Agent) {
  await vi.waitFor(
    async () => {
      if ((await agent.view()).running) throw new Error("still running");
    },
    { timeout: 5000, interval: 10 },
  );
  return agent.view();
}

const texts = (item: ChatItem | undefined) =>
  item?.role === "assistant"
    ? item.parts.map((p) => (p.type === "text" ? p.text : "")).join("")
    : item?.text;

describe("agent", () => {
  /** The tool names the model was offered on its next call. */
  async function offered(s: Setup): Promise<string[]> {
    let names: string[] = [];
    s.fake.respond([
      (context) => {
        // Replaying the system messages in order gives the current tool set.
        const tools = new Set<string>();
        for (const m of context.messages) {
          if (m.role !== "system") continue;
          for (const t of m.toolsAdded ?? []) tools.add(t.name);
          for (const t of m.toolsRemoved ?? []) tools.delete(t.name);
        }
        names = [...tools];
        return fauxAssistantMessage("好");
      },
    ]);
    await s.agent.send("嗨");
    await settled(s.agent);
    return names;
  }

  it("offers export_pdf and no web tools of our own", async () => {
    const names = await offered(await setup());
    expect(names).toContain("export_pdf");
    expect(names).not.toContain("web_search");
    expect(names).not.toContain("read_webpage");
  });

  it.each([
    [true, "Python 3.15"],
    [false, "這台電腦沒有可用的 Python"],
  ])("tells the model about Python (present: %s)", async (hasPython, line) => {
    const { agent, fake } = await setup({ hasPython });
    let system = "";
    fake.respond([
      (context) => {
        // The prompt travels in the system messages' named sections.
        system = context.messages
          .flatMap((m) =>
            m.role === "system" ? Object.values(m.sections ?? {}) : [],
          )
          .join(" ");
        return fauxAssistantMessage("好");
      },
    ]);
    await agent.send("嗨");
    await settled(agent);
    expect(system).toContain(line);
  });

  it.each([
    [true, "需要最新或要查證的資訊就用它"],
    [false, ""],
  ])(
    "tells the model about searching only when the built-in tools are on (on: %s)",
    async (search, line) => {
      const { agent, fake } = await setup({ search });
      let system = "";
      fake.respond([
        (context) => {
          system = context.messages
            .flatMap((m) =>
              m.role === "system" ? Object.values(m.sections ?? {}) : [],
            )
            .join(" ");
          return fauxAssistantMessage("好");
        },
      ]);
      await agent.send("嗨");
      await settled(agent);
      if (search) expect(system).toContain(line);
      else expect(system).not.toContain("需要最新或要查證");
    },
  );

  describe("Google's built-in tools", () => {
    it("loads as an inline extension that changes a Gemini 3+ request", async () => {
      const s = await setup({ search: true });
      s.fake.respond([fauxAssistantMessage("好")]);
      await s.agent.send("嗨");
      await settled(s.agent);
      const out = (await s.agent.beforeRequest({
        model: "gemini-4-hydrogen",
        contents: [],
        config: { tools: [] },
      })) as { config: { tools: unknown[]; toolConfig: unknown } };
      expect(out.config.tools).toEqual([
        { googleSearch: {} },
        { urlContext: {} },
      ]);
      expect(out.config.toolConfig).toEqual({
        includeServerSideToolInvocations: true,
      });
    });

    it("leaves requests alone when the model does not take them", async () => {
      const s = await setup({ search: false });
      s.fake.respond([fauxAssistantMessage("好")]);
      await s.agent.send("嗨");
      await settled(s.agent);
      const request = { model: "gemini-2.5-flash", contents: [], config: {} };
      expect(await s.agent.beforeRequest(request)).toBe(request);
    });

    const google = { model: "gemini-4-x", contents: [], config: {} };
    const hasTools = async (s: Setup) =>
      (
        (await s.agent.beforeRequest(google)) as {
          config: { tools?: unknown[] };
        }
      ).config.tools !== undefined;
    /** A scripted reply that first sends a Google request through the session's extensions. */
    const asRequest =
      (s: Setup, carried: boolean[], message: ReturnType<typeof error>) =>
      async () => {
        carried.push(await hasTools(s));
        return message;
      };
    const error = (errorMessage: string) =>
      fauxAssistantMessage([], { stopReason: "error", errorMessage });
    const limitZero = () =>
      error(
        '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details. limit: 0","status":"RESOURCE_EXHAUSTED"}}',
      );
    const wait = (s: Setup, calls: number) =>
      vi.waitFor(
        async () => {
          const v = await settled(s.agent);
          if (s.fake.calls() < calls) throw new Error("not retried yet");
          return v;
        },
        { timeout: 12000, interval: 20 },
      );
    const partsOf = (view: Awaited<ReturnType<typeof settled>>) => {
      const reply = view.items.find((i) => i.role === "assistant");
      return reply?.role === "assistant" ? reply : undefined;
    };

    it("a 429 limit-0 refusal is retried once without the tools; when that works, says so calmly and keeps search off", async () => {
      const s = await setup({ search: true });
      const carried: boolean[] = [];
      s.fake.respond([
        asRequest(s, carried, limitZero()),
        asRequest(s, carried, fauxAssistantMessage("沒搜尋的答案")),
      ]);
      await s.agent.send("今天天氣");
      const view = await wait(s, 2);
      expect(carried).toEqual([true, false]);
      expect(view.error).toBeNull();
      const reply = partsOf(view);
      expect(reply?.error).toBeNull();
      expect(reply?.parts).toContainEqual({
        type: "notice",
        text: "這個金鑰沒有開通 Google 搜尋，這次先不搜尋回答",
      });
      expect(reply?.parts).toContainEqual({
        type: "text",
        text: "沒搜尋的答案",
      });
      // Refused: off for this key from now on, the prompt line included.
      expect(await hasTools(s)).toBe(false);
      let system = "";
      s.fake.respond([
        (context) => {
          const last = context.messages
            .filter((m) => m.role === "system")
            .at(-1);
          system = Object.values(
            last?.role === "system" ? (last.sections ?? {}) : {},
          ).join(" ");
          return fauxAssistantMessage("二");
        },
      ]);
      await s.agent.send("二");
      await settled(s.agent);
      expect(system).toContain("工作資料夾");
      expect(system).not.toContain("需要最新或要查證");
    }, 20000);

    it("when the retry fails too, shows the original error and turns the tools back on", async () => {
      const s = await setup({ search: true });
      const carried: boolean[] = [];
      s.fake.respond([
        asRequest(s, carried, error("400 google_search is not supported")),
        asRequest(s, carried, error("something else broke")),
      ]);
      await s.agent.send("嗨");
      const view = await wait(s, 2);
      expect(carried).toEqual([true, false]);
      expect(s.fake.calls()).toBe(2);
      const reply = partsOf(view);
      expect(reply?.error).toContain("google_search is not supported");
      expect(reply?.parts.some((p) => p.type === "notice")).toBe(false);
      expect(await hasTools(s)).toBe(true);
    }, 20000);

    it("leaves a transient 503 to Pi's own retry, tools and all", async () => {
      const s = await setup({ search: true });
      const carried: boolean[] = [];
      s.fake.respond([
        asRequest(s, carried, error("503 service unavailable")),
        asRequest(s, carried, fauxAssistantMessage("好")),
      ]);
      await s.agent.send("嗨");
      const view = await wait(s, 2);
      expect(carried).toEqual([true, true]);
      expect(partsOf(view)?.parts.some((p) => p.type === "notice")).toBe(false);
      expect(partsOf(view)?.error).toBeNull();
      expect(await hasTools(s)).toBe(true);
    }, 20000);

    it("does nothing for a model without the tools", async () => {
      const s = await setup({ search: false });
      s.fake.respond([limitZero()]);
      await s.agent.send("嗨");
      const view = await settled(s.agent);
      expect(s.fake.calls()).toBe(1);
      expect(partsOf(view)?.error).toBe("用量已達上限，請稍後再試");
    });

    it("a bad key fails the same way without the tools, and is reported as a bad key", async () => {
      const s = await setup({ search: true });
      const carried: boolean[] = [];
      s.fake.respond([
        asRequest(s, carried, error("API key not valid")),
        asRequest(s, carried, error("API key not valid")),
      ]);
      await s.agent.send("嗨");
      const view = await wait(s, 2);
      expect(partsOf(view)?.error).toBe("API 金鑰無效，請到設定檢查");
      expect(await hasTools(s)).toBe(true);
    }, 20000);
  });

  it("runs a conversation, streams it and saves it", async () => {
    const { agent, fake, events } = await setup();
    fake.respond([fauxAssistantMessage("你好，我是助理")]);
    await agent.send("嗨");
    const view = await settled(agent);

    expect(view.items.map(texts)).toEqual(["嗨", "你好，我是助理"]);
    expect(view.title).toBe("嗨");
    expect(view.hasKey).toBe(true);
    expect(events.some((e) => e.type === "live")).toBe(true);
    expect(events.at(-1)).toMatchObject({
      type: "view",
      view: { running: false },
    });
    expect(existsSync(agent.file() ?? "")).toBe(true);
    expect(await agent.conversations()).toMatchObject([
      { id: view.conversationId, title: "嗨" },
    ]);
  });

  it("locks every 教材 file before a run, also files put there outside the app", async () => {
    const s = await setup();
    await addCourse(s.store, { name: "微積分" });
    await addCourse(s.store, { name: "線代" }); // no folder on disk: must not block the run
    const deep = path.join(s.root, "微積分", "教材", "講義");
    await mkdir(deep, { recursive: true });
    const file = path.join(deep, "a.txt");
    await writeFile(file, "x");
    expect((await stat(file)).mode & 0o200).not.toBe(0);
    s.fake.respond([fauxAssistantMessage("好")]);
    await s.agent.send("嗨");
    await settled(s.agent);
    expect((await stat(file)).mode & 0o200).toBe(0);
  });

  it("offers no grep or find, which need ripgrep and fd", async () => {
    const { agent, fake } = await setup();
    let names: string[] = [];
    fake.respond([
      (context) => {
        // The tool declarations travel in the transcript's system messages.
        names = context.messages.flatMap((m) =>
          m.role === "system" ? (m.toolsAdded ?? []).map((t) => t.name) : [],
        );
        return fauxAssistantMessage("好");
      },
    ]);
    await agent.send("嗨");
    await settled(agent);
    expect(names).toContain("powershell");
    expect(names).not.toContain("grep");
    expect(names).not.toContain("find");
  });

  it("shows a PowerShell step with its command and output", async () => {
    const { agent, fake } = await setup();
    fake.respond([
      fauxAssistantMessage(
        fauxToolCall("powershell", { command: "Write-Output 42" }),
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage("答案是 42"),
    ]);
    await agent.send("算");
    const view = await settled(agent);
    const reply = view.items[1];
    if (reply?.role !== "assistant") throw new Error("no reply");
    const step = reply.parts.find((p) => p.type === "tool");
    expect(step?.type === "tool" && step.step).toMatchObject({
      tool: "powershell",
      summary: "Write-Output 42",
      status: "done",
    });
    expect(step?.type === "tool" && step.step.output).toContain("42");
  });

  it("branches on edit, switches back and reopens the same tree", async () => {
    const { agent, fake, make } = await setup();
    fake.respond([fauxAssistantMessage("一")]);
    await agent.send("用中文");
    const first = await settled(agent);
    const firstId = first.items[0]!.id;

    fake.respond([fauxAssistantMessage("one")]);
    await agent.edit(firstId, "用英文");
    const edited = await settled(agent);
    expect(edited.items.map(texts)).toEqual(["用英文", "one"]);
    expect(edited.items[0]).toMatchObject({
      branch: { index: 1, count: 2 },
    });

    await agent.showBranch(firstId);
    const back = await agent.view();
    expect(back.items.map(texts)).toEqual(["用中文", "一"]);

    const again = make();
    await again.open(back.conversationId!);
    // Reopened, a conversation shows its newest branch, with the switcher.
    const reopened = await again.view();
    expect(reopened.items.map(texts)).toEqual(["用英文", "one"]);
    expect(reopened.items[0]).toMatchObject({ branch: { index: 1, count: 2 } });
    expect(fake.calls()).toBe(2);
  });

  it("stops a reply and keeps what was written", async () => {
    const { agent, fake, events } = await setup({ tokensPerSecond: 20 });
    fake.respond([fauxAssistantMessage("這是一段很長很長的回答，".repeat(20))]);
    await agent.send("寫長一點");
    await vi.waitFor(() => {
      if (!events.some((e) => e.type === "live")) throw new Error("no text");
    });
    await expect(agent.open("x")).rejects.toThrow("AI 還在做事，請先停止");
    await agent.stop();
    const view = await settled(agent);
    expect(view.items[1]).toMatchObject({ role: "assistant", stopped: true });
  });

  it("steers a run with a message sent while it works", async () => {
    const { agent, fake } = await setup({ tokensPerSecond: 50 });
    let seen = "";
    const second: FauxResponseFactory = (context) => {
      seen = JSON.stringify(context.messages);
      return fauxAssistantMessage("改成表格了");
    };
    fake.respond([
      fauxAssistantMessage([fauxToolCall("ls", { path: "." })], {
        stopReason: "toolUse",
      }),
      second,
    ]);
    await agent.send("整理");
    await agent.send("用表格");
    const view = await settled(agent);
    expect(seen).toContain("用表格");
    expect(view.items.map((i) => i.role)).toContain("user");
    expect(texts(view.items.at(-1))).toContain("改成表格了");
  });

  it("stops a run still being prepared without calling the model", async () => {
    const { agent, fake } = await setup();
    fake.respond([fauxAssistantMessage("不該出現")]);
    const sending = agent.send("嗨");
    await agent.stop();
    await sending;
    const view = await settled(agent);
    expect(fake.calls()).toBe(0);
    expect(view.items).toEqual([]);
  });

  it("asks for a key when there is none", async () => {
    const { agent } = await setup({ key: false });
    await expect(agent.send("嗨")).rejects.toThrow(
      "請先到 設定 → AI 貼上 faux 的 API 金鑰",
    );
    expect((await agent.view()).hasKey).toBe(false);
  });

  it("uses the 思考程度 set between two sends", async () => {
    const { agent, fake, store } = await setup();
    const seen: unknown[] = [];
    const reply: FauxResponseFactory = (_c, options) => {
      seen.push(options?.reasoning);
      return fauxAssistantMessage("好");
    };
    fake.respond([reply, reply]);
    await agent.send("想一想");
    await settled(agent);
    await updateAiSettings(store, { thinking: "high" });
    await agent.send("再想");
    await settled(agent);
    expect(seen).toEqual(["low", "high"]);
  });

  it("sends what the student is looking at, but shows only their text", async () => {
    const { agent, fake, store } = await setup();
    const courseId = await addCourse(store, { name: "統計學" });
    const assignmentId = await addAssignment(store, courseId, {
      title: "期中報告",
    });
    let seen = "";
    fake.respond([
      (context) => {
        seen = JSON.stringify(context.messages.at(-1));
        return fauxAssistantMessage("好");
      },
    ]);
    await agent.send("拆步驟", { assignmentId });
    const view = await settled(agent);
    expect(seen).toContain("現在：2026-11-22（日）15:30");
    expect(seen).toContain("作業：期中報告（統計學");
    expect(view.items[0]).toMatchObject({ role: "user", text: "拆步驟" });
    expect(view.title).toBe("拆步驟");
    expect((await agent.conversations())[0]?.title).toBe("拆步驟");
  });

  it("keeps a message's 作業 when it is edited, with the time brought up to date", async () => {
    const { agent, fake, store, setNow } = await setup();
    const courseId = await addCourse(store, { name: "統計學" });
    const assignmentId = await addAssignment(store, courseId, {
      title: "期中報告",
    });
    let seen = "";
    const reply: FauxResponseFactory = (context) => {
      seen = JSON.stringify(context.messages.at(-1));
      return fauxAssistantMessage("好");
    };
    fake.respond([reply, reply]);
    await agent.send("拆步驟", { assignmentId });
    const first = await settled(agent);
    setNow(new Date(2026, 10, 23, 9, 5));
    await agent.edit(first.items[0]!.id, "拆成三步");
    await settled(agent);
    expect(seen).toContain("作業：期中報告");
    expect(seen).toContain("現在：2026-11-23（一）09:05");
    expect(seen).toContain("拆成三步");
  });
});
