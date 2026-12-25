import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  isSignInCode,
  PERMISSIONS,
  quotaOf,
  type AntigravityDeps,
  type PermissionRequest,
  type SavedSession,
} from "./antigravity";
import { startToolServer } from "./mcp";
import { piEnvironment, piRuntime, type ModelRuntime } from "./pi";
import { appTool } from "./tools/define";

const script = path.join(__dirname, "test-fake-agy.mjs");

describe("antigravity", () => {
  let dir: string;
  let log: string;
  let runtime: ModelRuntime;
  let close: () => Promise<void>;
  let provider: Awaited<ReturnType<typeof antigravityProvider>>;

  /** A runtime whose agy is the fake one, with the given environment. */
  async function setup(
    env: Record<string, string> = {},
    exe?: string,
    mcpServers: unknown[] = [],
    more: Partial<AntigravityDeps> = {},
  ) {
    dir = await mkdtemp(path.join(os.tmpdir(), "agy-"));
    log = path.join(dir, "log.jsonl");
    piEnvironment(path.join(dir, "pi"));
    runtime = await piRuntime(path.join(dir, "pi"));
    Object.assign(process.env, { FAKE_AGY_LOG: log, ...env });
    provider = await antigravityProvider({
      cwd: () => dir,
      command: () => ({
        command: exe ?? process.execPath,
        args: [script],
        settings: path.join(dir, "agy", "settings.json"),
        usage: [script, "usage"],
      }),
      mcpServers: () => mcpServers,
      ...more,
    });
    runtime.registerProvider(ANTIGRAVITY_PROVIDER, provider.config);
    close = provider.close;
  }

  afterEach(async () => {
    await close?.();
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
    (existsSync(log) ? readFileSync(log, "utf8") : "")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(
        (l) =>
          JSON.parse(l) as {
            argv?: string[];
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

  /** What agy asked, the next being answered with `answer`. */
  const asked: PermissionRequest[] = [];
  const askWith =
    (answer: string | null) =>
    (request: PermissionRequest): Promise<string | null> => {
      asked.push(request);
      return Promise.resolve(answer);
    };
  beforeEach(() => void (asked.length = 0));

  const outcome = () => requests().find((r) => r.result?.outcome)?.result;

  it("answers with agy's words, its thinking and tool steps, asking the student what agy asks", async () => {
    await setup({}, undefined, [], { askPermission: askWith("yes") });
    const reply = await ask([user("hi")]);
    expect(reply.stopReason).toBe("stop");
    expect(reply.content).toEqual([
      { type: "thinking", thinking: "thinking\n▸ Read notes.txt\n" },
      { type: "text", text: "Hello there" },
    ]);
    expect(asked).toEqual([
      {
        title: "Read notes.txt",
        options: [
          { id: "no", name: "Reject" },
          { id: "yes", name: "Allow" },
        ],
      },
    ]);
    expect(outcome()).toEqual({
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
        { type: "http", name: "ai-calendar", url: server.url, headers: [] },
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
      // Checked as Pi checks its own model's calls.
      expect(wrong.content).toEqual([
        {
          type: "text",
          text: expect.stringMatching(
            /^tools: echo\nerror: Validation failed for tool "echo":\n\s+- text: missing/,
          ) as string,
        },
      ]);
    } finally {
      server.close();
    }
  });

  it("signs in with Google only on 登入 Google, through agy's own sign-in and the page's code", async () => {
    await setup({ FAKE_AGY_AUTH: "1" });
    expect(provider.signedOut()).toBe(false);
    const refused = await ask([user("hi")]);
    expect(refused.stopReason).toBe("error");
    expect(refused.errorMessage).toBe(
      "Antigravity 還沒登入，請按「登入 Google」",
    );
    expect(provider.signedOut()).toBe(true);
    expect(requests().some((r) => r.method === "authenticate")).toBe(false);

    const url = await provider.signIn();
    // Google asks which account first.
    expect(url).toBe(
      "https://accounts.google.com/o/oauth2/auth?client_id=fake&state=s&prompt=select_account+consent",
    );
    expect(provider.signInUrl()).toBe(url);
    await provider.finishSignIn("4/good");
    expect(provider.signInUrl()).toBeNull();
    expect(provider.signedOut()).toBe(false);
    expect((await ask([user("hi")])).stopReason).toBe("stop");
  });

  it("switches to another account while signed in, or gives the switch up", async () => {
    await setup();
    await provider.prepare();
    await provider.signIn();
    provider.cancelSignIn();
    expect(provider.signInUrl()).toBeNull();
    await expect(provider.finishSignIn("4/good")).rejects.toThrow(
      "no sign-in under way",
    );

    await provider.signIn();
    await provider.finishSignIn("4/good");
    // agy starts again, with the other account.
    expect((await ask([user("hi")])).stopReason).toBe("stop");
    const agents = requests().filter(
      (r) => r.argv && !r.argv.includes("--login"),
    );
    expect(agents).toHaveLength(2);
  });

  it("reads the quota with agy usage, and the plan from agy's session", async () => {
    await setup();
    await provider.prepare();
    expect(await provider.quota()).toEqual({
      plan: "Google AI Pro",
      groups: [
        {
          name: "Gemini Models",
          limits: [
            {
              window: "weekly",
              remaining: 0.55,
              resetsAt: "2026-12-14T16:17:29Z",
            },
            { window: "5h", remaining: 0.1, resetsAt: "2026-12-10T16:38:04Z" },
          ],
        },
      ],
    });
    // What it cannot read is left out.
    expect(
      quotaOf(
        JSON.stringify({
          command: {
            data: { groups: [{ name: "X", buckets: [{ window: "5h" }] }, 3] },
          },
        }),
        null,
      ),
    ).toEqual({ plan: null, groups: [{ name: "X", limits: [] }] });
  });

  it("takes from the clipboard only the code Google's page shows, or that page's address", () => {
    for (const text of [
      "4/0AbCdEf_gh-IjKlMnOp",
      " 4/0AbCdEf_gh-IjKlMnOp\n",
      "https://antigravity.google/oauth-callback?state=s&code=4/0AbC",
    ])
      expect(isSignInCode(text), text).toBe(true);
    for (const text of [
      "",
      "4/short",
      "我的作業筆記",
      "4/0AbCdEf_gh-IjKlMnOp 和別的字",
      "https://example.com/?code=4/0AbC",
    ])
      expect(isSignInCode(text), text).toBe(false);
  });

  it("ends the sign-in on a wrong code, and 登入 Google pressed again starts a new one", async () => {
    await setup({ FAKE_AGY_AUTH: "1" });
    await ask([user("hi")]);
    await provider.signIn();
    await expect(provider.finishSignIn("4/old")).rejects.toThrow(
      "invalid_grant",
    );
    expect(provider.signInUrl()).toBeNull();
    expect(provider.signedOut()).toBe(true);
    // Pressed twice: the first sign-in ends, the second takes the code.
    await provider.signIn();
    await provider.signIn();
    await provider.finishSignIn("4/good");
    const logins = requests().filter((r) => r.argv?.includes("--login"));
    expect(logins).toHaveLength(3);
    expect(provider.signedOut()).toBe(false);
  });

  it("turns agy's question down when no one answers it", async () => {
    await setup({}, undefined, [], { askPermission: askWith(null) });
    await ask([user("hi")]);
    expect(asked).toHaveLength(1);
    expect(outcome()).toEqual({ outcome: { outcome: "cancelled" } });
    // Nor is an option agy did not offer taken.
    await setup({}, undefined, [], { askPermission: askWith("maybe") });
    await ask([user("hi")]);
    expect(outcome()).toEqual({ outcome: { outcome: "cancelled" } });
  });

  it("ends the question when the student stops the turn", async () => {
    const controller = new AbortController();
    let ended = false;
    await setup({}, undefined, [], {
      askPermission: (_request, signal) =>
        new Promise((resolve) => {
          expect(signal!.aborted).toBe(false);
          signal!.addEventListener("abort", () => {
            ended = true;
            resolve(null);
          });
          controller.abort();
        }),
    });
    await ask([user("hi")], { signal: controller.signal });
    expect(ended).toBe(true);
  });

  it("lists agy's own options from a session started before the first message, which then goes to it", async () => {
    const onOptions = vi.fn();
    await setup({}, undefined, [], { onOptions });
    // Only the 權限, the app's own, before agy lists its options.
    expect(provider.choices().map((c) => c.category)).toEqual(["permission"]);
    await provider.prepare();
    expect(onOptions).toHaveBeenCalled();
    expect(provider.choices()).toEqual([
      {
        category: "model",
        value: "neon",
        options: [
          { value: "neon", name: "Gemini 4 Neon" },
          { value: "opus", name: "Claude Opus 5.5" },
        ],
      },
      {
        category: "thought_level",
        value: "Medium",
        options: [
          { value: "Low", name: "Low" },
          { value: "Medium", name: "Medium" },
          { value: "High", name: "High" },
        ],
      },
      {
        category: "permission",
        value: "request-review",
        options: PERMISSIONS.map(({ value, name, description }) => ({
          value,
          name,
          description,
        })),
      },
    ]);
    // Once known, no second spare session.
    await provider.prepare();
    await ask([user("hi")]);
    expect(requests().filter((r) => r.method === "session/new")).toHaveLength(
      1,
    );
    expect(prompts()[0]!.sessionId).toBe("s1");
    expect(prompts()[0]!.prompt[0]!.text).toContain("Be kind.");
  });

  it("applies the student's picks among agy's options, and leaves agy's own for one it no longer offers", async () => {
    const choices: Record<string, string> = {
      model: "opus",
      thought_level: "High",
      permission: "always-proceed",
    };
    await setup({}, undefined, [], { choices: () => choices });
    await ask([user("hi")]);
    const set = () =>
      requests()
        .filter((r) => r.method === "session/set_config_option")
        .map((r) => r.params);
    // The model first: the thinking levels offered may depend on it.
    expect(set()).toEqual([
      { sessionId: "s1", configId: "model", value: "opus" },
      { sessionId: "s1", configId: "thought", value: "High" },
    ]);
    expect(provider.choices().map((c) => c.value)).toEqual([
      "opus",
      "High",
      "always-proceed",
    ]);
    choices.thought_level = "Turbo";
    expect(provider.choices()[1]!.value).toBe("High");
  });

  it("never signs in ahead of the first message, and says agy is signed out", async () => {
    await setup({ FAKE_AGY_AUTH: "1" });
    await provider.prepare();
    expect(requests().some((r) => r.method === "authenticate")).toBe(false);
    expect(provider.signedOut()).toBe(true);
    expect(provider.choices().map((c) => c.category)).toEqual(["permission"]);
    await provider.signIn();
    await provider.finishSignIn("4/good");
    await provider.prepare();
    expect(provider.choices()).toHaveLength(3);
  });

  it("allows the app's own tools without asking, and asks about any other", async () => {
    await setup({}, undefined, [], {
      askPermission: askWith("deny"),
      ownTool: (server, tool) =>
        server === "ai-calendar" && ["echo", "read_courses"].includes(tool),
    });
    const own = await ask([user("ask mcp ai-calendar echo")]);
    expect(own.content).toEqual([
      {
        type: "text",
        text: JSON.stringify({ outcome: "selected", optionId: "allow" }),
      },
    ]);
    expect(asked).toEqual([]);
    // Loaded at once, it comes under its own name.
    const eager = await ask([user("ask eager ai-calendar read_courses")]);
    expect(eager.content).toEqual(own.content);
    expect(asked).toEqual([]);
    for (const [server, tool] of [
      ["ai-calendar", "rm"],
      ["other", "echo"],
    ]) {
      await ask([user(`ask mcp ${server} ${tool}`)]);
      expect(asked.at(-1)?.title).toBe(`MCP Tool ${tool}`);
    }
    await ask([user("ask eager other read_courses")]);
    expect(asked.at(-1)?.title).toBe("Run mcp_other_read_courses");
    // Another tool is asked about, whatever its input says.
    await ask([user("ask shell ai-calendar echo")]);
    expect(asked.at(-1)?.title).toBe("Run rm -rf C:\\Users");
    expect(asked).toHaveLength(4);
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

  it("sends no prompt when 停止 comes while the session is being made", async () => {
    const controller = new AbortController();
    await setup({}, undefined, [], {
      choices: () => {
        controller.abort();
        return {};
      },
    });
    const reply = await ask([user("hi")], { signal: controller.signal });
    expect(reply.stopReason).toBe("aborted");
    expect(prompts()).toEqual([]);
  });

  it("goes on in agy's session after 停止", async () => {
    await setup();
    const controller = new AbortController();
    const reply = ask([user("please wait")], { signal: controller.signal });
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    controller.abort();
    await ask([user("please wait"), await reply, user("go on")]);
    const [one, two] = prompts();
    expect(two!.sessionId).toBe(one!.sessionId);
    expect(two!.prompt).toEqual([{ type: "text", text: "go on" }]);
  });

  it("takes a conversation up again in the session agy had for it, after agy started again", async () => {
    const saved = new Map<string, SavedSession>();
    const sessions = {
      get: (id: string) => Promise.resolve(saved.get(id) ?? null),
      set: (id: string, s: SavedSession | null) =>
        void (s ? saved.set(id, s) : saved.delete(id)),
    };
    const choices: Record<string, string> = {};
    await setup({}, undefined, [], { sessions, choices: () => choices });
    const reply = await ask([user("hi")]);
    choices.permission = "always-proceed";
    await ask([user("hi"), reply, user("more")]);
    expect(requests().filter((r) => r.argv)).toHaveLength(2);
    expect(requests().filter((r) => r.method === "session/new")).toHaveLength(
      1,
    );
    expect(prompts()[1]).toEqual({
      sessionId: "s1",
      prompt: [{ type: "text", text: "more" }],
    });

    // One agy no longer has, or a conversation that changed, starts afresh with what was said.
    saved.set("conv-1", { ...saved.get("conv-1")!, acpSession: "gone" });
    choices.permission = "request-review";
    await ask([user("hi"), reply, user("more"), reply, user("again")]);
    expect(prompts()[2]!.prompt[0]!.text).toContain("<conversation_so_far>");
    choices.permission = "always-proceed";
    await ask([user("hello"), reply, user("again")]);
    expect(prompts()[3]!.prompt[0]!.text).toContain("<conversation_so_far>");
    expect(prompts()[3]!.prompt.at(-1)!.text).toBe("again");
  });

  it("gives agy a message sent while it works at once, and shows what comes of it as its reply", async () => {
    await setup({}, undefined, [], { askPermission: askWith("yes") });
    const first = ask([user("please wait")]);
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    provider.steer("conv-1", "hi", []);
    // The turn it was on ends; Pi then delivers the message.
    const reply = await first;
    expect(reply.stopReason).toBe("stop");
    const second = await ask([user("please wait"), reply, user("hi")]);
    expect(second.content).toContainEqual({
      type: "text",
      text: "Hello there",
    });
    expect(prompts().map((p) => p.prompt.at(-1)!.text)).toEqual([
      "please wait",
      "hi",
    ]);
    // The conversation goes on in the same session.
    await ask([user("please wait"), reply, user("hi"), second, user("more")]);
    expect(prompts()[2]).toEqual({
      sessionId: "s1",
      prompt: [{ type: "text", text: "more" }],
    });
    // Nothing under way: Pi alone delivers it.
    provider.steer("conv-1", "later", []);
    expect(prompts()).toHaveLength(3);
  });

  it("turns agy's question down when the student sends a message instead", async () => {
    let seen: AbortSignal | undefined;
    await setup({}, undefined, [], {
      askPermission: (_request, signal) =>
        new Promise((resolve) => {
          seen = signal;
          signal?.addEventListener("abort", () => resolve(null));
        }),
    });
    const first = ask([user("ask then wait")]);
    await vi.waitFor(() => expect(seen).toBeDefined());
    provider.steer("conv-1", "go on: echo", []);
    await first;
    expect(seen!.aborted).toBe(true);
    await vi.waitFor(() =>
      expect(outcome()).toEqual({ outcome: { outcome: "cancelled" } }),
    );
  });

  it("shows what agy says right after it ends a turn as the next one's reply", async () => {
    await setup();
    const first = ask([user("please wait")]);
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    // The fake answers it in the same breath as it ends the first.
    provider.steer("conv-1", "at once", []);
    const reply = await first;
    expect(reply.content).toEqual([]);
    const second = await ask([user("please wait"), reply, user("at once")]);
    expect(second.content).toEqual([{ type: "text", text: "Now" }]);
  });

  it("gives agy the whole conversation again after another model answered in it", async () => {
    await setup();
    const reply = await ask([user("hi")]);
    const other = { ...reply, provider: "google" };
    await ask([user("hi"), reply, user("more"), other, user("again")]);
    const last = prompts().at(-1)!;
    expect(last.sessionId).toBe("s2");
    expect(last.prompt[0]!.text).toContain("<conversation_so_far>");
    expect(last.prompt.at(-1)!.text).toBe("again");
  });

  it("gives agy the app's instructions after a 停止 before the first message was sent", async () => {
    const controller = new AbortController();
    await setup({}, undefined, [], {
      // Asked for as the session is there and its options are being set.
      choices: () => {
        if (requests().some((r) => r.method === "session/new"))
          controller.abort();
        return { model: "x" };
      },
    });
    await ask([user("hi")], { signal: controller.signal });
    expect(prompts()).toHaveLength(0);
    await ask([user("hi"), user("again")]);
    expect(prompts()[0]!.prompt[0]!.text).toContain("<app_instructions>");
  });

  it("stops agy on a message Pi will not deliver, and starts over", async () => {
    await setup();
    const first = ask([user("please wait")]);
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    provider.steer("conv-1", "wait more", []);
    const reply = await first;
    provider.drop("conv-1");
    await vi.waitFor(() =>
      expect(requests().some((r) => r.method === "session/cancel")).toBe(true),
    );
    // The fake waits on it again: what was said before is in the prompt.
    void ask([user("please wait"), reply, user("hi")]);
    await vi.waitFor(() => expect(prompts()).toHaveLength(3));
    expect(prompts()[2]!.sessionId).toBe("s2");
  });

  it("starts over after a turn agy cancelled in a conversation that changed", async () => {
    await setup();
    const controller = new AbortController();
    const reply = ask([user("please wait")], { signal: controller.signal });
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    controller.abort();
    await reply;
    // As the conversation is when the stopped turn left nothing of its own.
    await ask([user("hi")]);
    const [one, two] = prompts();
    expect(two!.sessionId).not.toBe(one!.sessionId);
  });

  it("starts agy again when the app's tools changed since it started", async () => {
    let names: string[] = [];
    await setup({}, undefined, [], { toolNames: () => names });
    await provider.prepare();
    names = ["echo"];
    await ask([user("hi")]);
    // A second process, whose first session the message goes to with the app's instructions.
    expect(requests().filter((r) => r.method === "initialize")).toHaveLength(2);
    expect(requests().filter((r) => r.method === "session/new")).toHaveLength(
      2,
    );
    expect(prompts()[0]!.prompt[0]!.text).toContain("Be kind.");
    // The same tools: the same process.
    await ask([user("hi"), user("again")]);
    expect(requests().filter((r) => r.method === "initialize")).toHaveLength(2);
  });

  it("writes the 權限 picked to agy's settings, keeping the others, and starts agy again when it changes", async () => {
    const choices: Record<string, string> = {};
    await setup({}, undefined, [], { choices: () => choices });
    const file = path.join(dir, "agy", "settings.json");
    const settings = () =>
      JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    await ask([user("hi")]);
    // agy's own default.
    expect(settings()).toEqual({ toolPermission: "request-review" });

    writeFileSync(file, JSON.stringify({ toolPermission: "x", theme: "dark" }));
    choices.permission = "always-proceed";
    await ask([user("hi"), user("more")]);
    expect(settings()).toEqual({
      toolPermission: "always-proceed",
      theme: "dark",
    });
    const started = () => requests().filter((r) => r.argv).length;
    expect(started()).toBe(2);

    // The same pick: the same agy.
    await ask([user("again")]);
    expect(started()).toBe(2);
    // One it does not have: agy's own default.
    choices.permission = "strict";
    expect(provider.choices().at(-1)!.value).toBe("request-review");
  });

  it("leaves agy's settings alone when it cannot read them", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await setup();
    const file = path.join(dir, "agy", "settings.json");
    mkdirSync(path.dirname(file), { recursive: true });
    const mine = '{\n  // mine\n  "theme": "dark"\n}\n';
    writeFileSync(file, mine);
    await ask([user("hi")]);
    expect(prompts()).toHaveLength(1);
    expect(readFileSync(file, "utf8")).toBe(mine);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("keeps agy's settings when their file starts with a BOM", async () => {
    await setup();
    const file = path.join(dir, "agy", "settings.json");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '\uFEFF{"theme":"dark"}');
    await ask([user("hi")]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      theme: "dark",
      toolPermission: "request-review",
    });
  });

  it("tells agy the app's version", async () => {
    await setup({}, undefined, [], { version: "9.8.7" });
    await ask([user("hi")]);
    const init = requests().find((r) => r.method === "initialize");
    expect(init?.params?.clientInfo).toMatchObject({ version: "9.8.7" });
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
    // With settings of its own, apart from the student's own agy.
    const own = agyCommand({}, "C:\\Users\\s");
    expect(own.args).toEqual(["acp", "--cli_dir_name", "ai-calendar"]);
    expect(own.settings).toBe(
      path.join(
        "C:\\Users\\s",
        ".gemini",
        "antigravity-cli",
        "ai-calendar",
        "settings.json",
      ),
    );
  });
});
