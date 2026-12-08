import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  AGY_MISSING,
  ANTIGRAVITY_MODEL,
  ANTIGRAVITY_PROVIDER,
  agyCommand,
  antigravityProvider,
} from "./antigravity";
import { startToolServer } from "./mcp";
import { piEnvironment, piRuntime, type ModelRuntime } from "./pi";
import { appTool } from "./tools/define";

const script = path.join(__dirname, "test-fake-agy.mjs");
const bridge = path.join(
  __dirname,
  "../../../resources/scripts/mcp_bridge.mjs",
);

describe("antigravity", () => {
  let dir: string;
  let log: string;
  let runtime: ModelRuntime;
  let close: () => void;

  /** A runtime whose agy is the fake one, with the given environment. */
  async function setup(
    env: Record<string, string> = {},
    exe?: string,
    mcpServers: unknown[] = [],
  ) {
    dir = await mkdtemp(path.join(os.tmpdir(), "agy-"));
    log = path.join(dir, "log.jsonl");
    piEnvironment(path.join(dir, "pi"));
    runtime = await piRuntime(path.join(dir, "pi"));
    Object.assign(process.env, { FAKE_AGY_LOG: log, ...env });
    const provider = await antigravityProvider({
      cwd: () => dir,
      command: () => ({
        command: exe ?? process.execPath,
        args: [script],
      }),
      mcpServers: () => mcpServers,
    });
    runtime.registerProvider(ANTIGRAVITY_PROVIDER, provider.config);
    close = provider.close;
  }

  afterEach(() => {
    close?.();
    delete process.env.FAKE_AGY_AUTH;
  });

  const user = (text: string): Message => ({
    role: "user",
    content: text,
    timestamp: Date.now(),
  });

  async function ask(
    messages: Message[],
    options: {
      signal?: AbortSignal;
      reasoning?: "low" | "medium" | "high";
    } = {},
  ): Promise<AssistantMessage> {
    const model = runtime.getModel(ANTIGRAVITY_PROVIDER, ANTIGRAVITY_MODEL)!;
    const stream = runtime.streamSimple(
      model,
      { systemPrompt: "Be kind.", messages },
      { sessionId: "conv-1", ...options },
    );
    return stream.result();
  }

  const requests = () =>
    readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map(
        (l) =>
          JSON.parse(l) as {
            method?: string;
            params?: Record<string, unknown>;
            result?: Record<string, unknown>;
          },
      );
  const prompts = () =>
    requests()
      .filter((r) => r.method === "session/prompt")
      .map(
        (r) => r.params as { sessionId: string; prompt: { text?: string }[] },
      );

  it("answers with agy's words, its thinking and tool steps, allowing what it asks", async () => {
    await setup();
    const reply = await ask([user("hi")]);
    expect(reply.stopReason).toBe("stop");
    expect(reply.content).toEqual([
      { type: "thinking", thinking: "thinking\n▸ Read notes.txt\n" },
      { type: "text", text: "Hello there" },
    ]);
    const answer = requests().find((r) => r.result?.outcome);
    expect(answer?.result).toEqual({
      outcome: { outcome: "selected", optionId: "yes" },
    });
    const [first] = prompts();
    expect(first!.prompt[0]!.text).toContain("Be kind.");
    expect(first!.prompt.at(-1)!.text).toBe("hi");
  });

  it("sends only the new message while the conversation goes on, and starts over when it changes", async () => {
    await setup();
    const reply = await ask([user("hi")]);
    await ask([user("hi"), reply, user("more")]);
    let [, second] = prompts();
    expect(second!.sessionId).toBe("s1");
    expect(second!.prompt).toEqual([{ type: "text", text: "more" }]);

    // An edited earlier message: a new agy session that gets the conversation so far.
    await ask([user("hello"), reply, user("again")]);
    [, , second] = prompts();
    expect(second!.sessionId).toBe("s2");
    expect(second!.prompt[0]!.text).toContain("<conversation_so_far>");
    expect(second!.prompt.at(-1)!.text).toBe("again");
  });

  it("gives agy the app's tools over MCP", async () => {
    const server = await startToolServer(() => [
      appTool({
        name: "echo",
        label: "回聲",
        description: "Echo.",
        params: z.object({ text: z.string() }),
        run: ({ text }) => Promise.resolve(`echo ${text}`),
      }),
    ]);
    try {
      await setup({}, undefined, [
        {
          name: "ai-calendar",
          command: process.execPath,
          args: [bridge],
          env: [
            { name: "ELECTRON_RUN_AS_NODE", value: "1" },
            { name: "AI_CALENDAR_MCP_URL", value: server.url },
          ],
        },
      ]);
      const reply = await ask([user('call echo {"text":"hi"}')]);
      expect(reply.content).toEqual([
        { type: "text", text: "tools: echo\nresult: echo hi" },
      ]);
      const wrong = await ask([
        user('call echo {"text":"hi"}'),
        reply,
        user("call echo {}"),
      ]);
      expect(wrong.content).toEqual([
        { type: "text", text: "tools: echo\nerror: 輸入有誤" },
      ]);
    } finally {
      server.close();
    }
  });

  it("signs in with Google when agy has no account", async () => {
    await setup({ FAKE_AGY_AUTH: "1" });
    expect((await ask([user("hi")])).stopReason).toBe("stop");
    expect(requests().find((r) => r.method === "authenticate")?.params).toEqual(
      {
        methodId: "oauth-personal",
      },
    );
  });

  it("sets agy's thinking level to the one picked", async () => {
    await setup();
    await ask([user("hi")], { reasoning: "high" });
    expect(
      requests().find((r) => r.method === "session/set_config_option")?.params,
    ).toEqual({ sessionId: "s1", configId: "thought", value: "High" });
  });

  it("cancels agy's turn on 停止", async () => {
    await setup();
    const controller = new AbortController();
    const reply = ask([user("please wait")], { signal: controller.signal });
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    controller.abort();
    expect((await reply).stopReason).toBe("aborted");
    expect(requests().some((r) => r.method === "session/cancel")).toBe(true);
  });

  it("says how to install agy when it is not there", async () => {
    await setup({}, path.join(os.tmpdir(), "no-such-agy.exe"));
    const reply = await ask([user("hi")]);
    expect(reply.stopReason).toBe("error");
    expect(reply.errorMessage).toBe(AGY_MISSING);
  });

  it("runs the installed agy, else the one on the PATH", () => {
    expect(agyCommand({}).command).toBe("agy");
    expect(agyCommand({ LOCALAPPDATA: "Z:\\none" }).command).toBe("agy");
    expect(agyCommand({}).args).toEqual(["acp"]);
  });
});
