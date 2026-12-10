import type {
  AssistantMessage,
  AssistantMessageEventStream,
  ImageContent,
  Message,
  Model,
  SimpleStreamOptions,
  TextContent,
  TranscriptContext,
} from "@earendil-works/pi-ai";
import { existsSync } from "node:fs";
import path from "node:path";
import { AcpError, startAcp, type AcpConnection } from "./acp";
import type { ModelRuntime } from "./pi";

type ProviderConfigInput = Parameters<ModelRuntime["registerProvider"]>[1];

/**
 * Google's Antigravity CLI as a Pi model: each model call is one prompt to `agy acp`, which runs
 * its own tools and answers on the student's own Google account. Pi keeps the conversation; agy
 * keeps a session per conversation and only gets the new messages.
 */
export const ANTIGRAVITY_PROVIDER = "antigravity";
export const ANTIGRAVITY_API = "antigravity-acp";
export const ANTIGRAVITY_MODEL = "antigravity";

export const AGY_MISSING =
  "找不到 Antigravity CLI（agy），請先安裝：在 PowerShell 執行 irm https://antigravity.google/cli/install.ps1 | iex";

type Command = { command: string; args: string[] };

/** A question agy asks before it acts, with agy's own answers. */
export type PermissionRequest = {
  title: string;
  options: { id: string; name: string }[];
};

/** The categories of agy's own options the student picks from: its thinking level. */
export const AGY_CHOICES = ["thought_level"] as const;

/**
 * agy's 權限, the three its own CLI offers: how much it does before asking. ACP has no setting for
 * them, so each is a way of starting agy and the mode its sessions run in; agy's settings file
 * has one, but `agy acp` ignores it.
 */
export const PERMISSIONS = [
  {
    value: "request_review",
    name: "請求審核",
    description: "指令在沙盒裡執行，重要的操作先問你。",
    args: ["--sandbox"],
    mode: "default",
  },
  {
    value: "auto",
    name: "自動",
    description: "由 Antigravity 判斷指令能不能直接執行。",
    args: [],
    mode: "auto",
  },
  {
    value: "turbo",
    name: "Turbo",
    description: "所有指令都直接執行，不受限制。",
    args: ["--dangerously-skip-permissions"],
    mode: "default",
  },
] as const;

/** agy's own default, as its CLI shows it. */
const DEFAULT_PERMISSION = "auto";

/**
 * An option the student picks among: agy's thinking level as it lists it, or its 權限.
 * `value` is the student's pick, else agy's own.
 */
export type Choice = {
  category: (typeof AGY_CHOICES)[number] | "permission";
  value: string;
  options: { value: string; name: string; description?: string }[];
};

export type AntigravityDeps = {
  /** The 工作資料夾 the agent works in. */
  cwd: () => string;
  /** The agent process; `agy acp` by default. */
  command?: () => Command;
  /** MCP servers each agy session gets, in ACP's form: the app's own tools. */
  mcpServers?: () => unknown[];
  /**
   * The names of the tools those servers serve now. agy lists an MCP server's tools once a process
   * and shows its model only those, so when they change (the first message builds them, after the
   * spare session was made) agy is started again.
   */
  toolNames?: () => readonly string[];
  /** The app's version, told to agy. */
  version?: string;
  /**
   * Puts agy's question to the student; resolves to the option picked, or null when the turn
   * stops first. Without it every question is turned down.
   */
  askPermission?: (
    request: PermissionRequest,
    signal?: AbortSignal,
  ) => Promise<string | null>;
  /**
   * Whether a tool of one of `mcpServers` is the app's own, which agy may call without asking
   * the student: it is what the student does in the app, and can be undone.
   */
  ownTool?: (server: string, tool: string) => boolean;
  /** What the student picked among agy's options and 權限, by category; agy's own where none. */
  choices?: () => Record<string, string>;
  /** agy's options became known or changed. */
  onOptions?: () => void;
};

/** Where the installer puts agy, else whatever `agy` the PATH finds. */
export function agyCommand(env: NodeJS.ProcessEnv = process.env): Command {
  const local = env.LOCALAPPDATA;
  const installed = local ? path.join(local, "agy", "bin", "agy.exe") : null;
  return {
    command: installed && existsSync(installed) ? installed : "agy",
    args: ["acp"],
  };
}

type ConfigOption = {
  id: string;
  category?: string;
  currentValue?: unknown;
  options?: { value: string; name?: string; description?: string }[];
};

type Thread = {
  acpSession: string;
  /** The 工作資料夾 and MCP servers it was made with (`setupOf`). */
  setup: string;
  /** The student messages agy has, by key, oldest first. */
  sent: string[];
  config: ConfigOption[];
};

type Update = { sessionUpdate?: string; [key: string]: unknown };

type Agent = {
  acp: AcpConnection;
  /** The MCP tools and 權限 it was started with (`started`). */
  started: string;
  ready: Promise<{ image: boolean }>;
  listeners: Map<string, (update: Update) => void>;
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const zeroUsage = (): AssistantMessage["usage"] => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});

const textOf = (content: Message["content"]): string =>
  typeof content === "string"
    ? content
    : content
        .filter((c): c is TextContent => c.type === "text")
        .map((c) => c.text)
        .join("\n");

const imagesOf = (content: Message["content"]): ImageContent[] =>
  typeof content === "string"
    ? []
    : content.filter((c): c is ImageContent => c.type === "image");

/** What identifies a student message across calls: its text and how many images it has. */
const keyOf = (m: Message): string =>
  `${textOf(m.content)}\u0000${imagesOf(m.content).length}`;

function transcript(messages: readonly Message[]): string {
  return messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map(
      (m) =>
        `${m.role === "user" ? "Student" : "Assistant"}:\n${textOf(m.content)}`,
    )
    .join("\n\n");
}

/**
 * The Pi provider; `close` ends the agy process. agy lists its options only with a session, so
 * `prepare` starts one ahead of the first message, which then goes to it, signing in with Google
 * only when `signIn` says so; `choices` are those options, empty until then.
 */
export async function antigravityProvider(deps: AntigravityDeps): Promise<{
  config: ProviderConfigInput;
  prepare: (signIn: boolean) => Promise<void>;
  choices: () => Choice[];
  close: () => void;
}> {
  // ESM-only, and the main bundle is CommonJS (see loadPi).
  const { createAssistantMessageEventStream, getCurrentSystemPrompt } =
    await import("@earendil-works/pi-ai");
  const command = deps.command ?? (() => agyCommand());
  let agent: Agent | null = null;
  const threads = new Map<string, Thread>();
  /** The stop signal of the prompt running in each agy session. */
  const signals = new Map<string, AbortSignal | undefined>();
  /** agy's options as it last listed them. */
  let listed: ConfigOption[] = [];
  /** A session started ahead of the first message (`prepare`), for it to go to. */
  let spare: Promise<Thread | null> | null = null;

  function sawConfig(config: ConfigOption[]): void {
    if (config.length === 0) return;
    listed = config;
    deps.onOptions?.();
  }

  /** The student's pick for a category, when agy still offers it. */
  function picked(option: ConfigOption): string | undefined {
    const want = deps.choices?.()[option.category ?? ""];
    return option.options?.some((o) => o.value === want) ? want : undefined;
  }

  /** What a session is made with; one made with other is not used. */
  const setupOf = (cwd: string, mcpServers: unknown[]) =>
    JSON.stringify([cwd, mcpServers]);

  /** The 權限 the student picked, else agy's own. */
  function permission(): (typeof PERMISSIONS)[number] {
    const want = deps.choices?.().permission;
    return (
      PERMISSIONS.find((p) => p.value === want) ??
      PERMISSIONS.find((p) => p.value === DEFAULT_PERMISSION)!
    );
  }

  /** What an agy process starts with: the app's tools now and the 權限. */
  const started = () =>
    JSON.stringify([deps.toolNames?.() ?? [], permission().value]);

  /** The spare session, when it was made for this 工作資料夾 and these MCP servers. */
  async function takeSpare(setup: string): Promise<Thread | null> {
    const taken = spare;
    spare = null;
    const thread = taken && (await taken);
    return thread?.setup === setup ? thread : null;
  }

  /** Ends the agy process and forgets its sessions. */
  function closeAgent(): void {
    agent?.acp.close();
    agent = null;
    threads.clear();
    spare = null;
  }

  /** The agy process, started again when the app's tools or the 權限 changed since it started. */
  function start(): Agent {
    const now = started();
    if (agent?.started === now) return agent;
    if (agent) closeAgent();
    const { command: exe, args } = command();
    const acp = startAcp(exe, [...args, ...permission().args], {
      cwd: deps.cwd(),
    });
    const listeners = new Map<string, (update: Update) => void>();
    acp.onNotification((method, params) => {
      if (method !== "session/update" || !isObj(params)) return;
      const id = params.sessionId;
      if (typeof id === "string" && isObj(params.update))
        listeners.get(id)?.(params.update);
    });
    // agy decides what to ask; the student answers with agy's own options.
    acp.onRequest((method, params) => {
      if (method !== "session/request_permission" || !isObj(params))
        return undefined;
      return askStudent(params);
    });
    const ready = acp
      .request<Record<string, unknown>>("initialize", {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: {
          name: "ai-calendar",
          title: "AI日曆",
          version: deps.version ?? "0.0.0",
        },
      })
      .then((result) => {
        const caps = isObj(result.agentCapabilities)
          ? result.agentCapabilities
          : {};
        const prompt = isObj(caps.promptCapabilities)
          ? caps.promptCapabilities
          : {};
        return { image: prompt.image === true };
      });
    const current: Agent = { acp, started: now, ready, listeners };
    agent = current;
    void acp.closed.then(() => {
      // A process closed and replaced since leaves its successor's sessions be.
      if (agent !== current) return;
      agent = null;
      threads.clear();
      spare = null;
    });
    // An unhandled rejection here would crash the app; callers see the error themselves.
    ready.catch(() => undefined);
    return current;
  }

  async function askStudent(params: Record<string, unknown>): Promise<unknown> {
    const given = (Array.isArray(params.options) ? params.options : []).filter(
      isObj,
    );
    const options = given.flatMap((o) =>
      typeof o.optionId === "string"
        ? [
            {
              id: o.optionId,
              name: typeof o.name === "string" ? o.name : o.optionId,
            },
          ]
        : [],
    );
    const call = isObj(params.toolCall) ? params.toolCall : {};
    // agy asks before every MCP tool, and offers no lasting allow for them.
    const input = isObj(call.rawInput) ? call.rawInput : {};
    const once = given.find((o) => o.kind === "allow_once")?.optionId;
    if (
      typeof once === "string" &&
      typeof input.ServerName === "string" &&
      typeof input.ToolName === "string" &&
      deps.ownTool?.(input.ServerName, input.ToolName)
    )
      return { outcome: { outcome: "selected", optionId: once } };
    const session =
      typeof params.sessionId === "string" ? params.sessionId : "";
    const picked =
      deps.askPermission && options.length > 0
        ? await deps.askPermission(
            {
              title: typeof call.title === "string" ? call.title : "",
              options,
            },
            signals.get(session),
          )
        : null;
    return picked !== null && options.some((o) => o.id === picked)
      ? { outcome: { outcome: "selected", optionId: picked } }
      : { outcome: { outcome: "cancelled" } };
  }

  /**
   * A new agy session in `cwd`. When agy has no account it signs in with Google first, or, with
   * `signIn` false, fails.
   */
  async function newSession(
    a: Agent,
    cwd: string,
    mcpServers: unknown[],
    signIn = true,
  ): Promise<Thread> {
    type Created = { sessionId: string; configOptions?: ConfigOption[] };
    const create = () =>
      a.acp.request<Created>("session/new", { cwd, mcpServers });
    let created: Created;
    try {
      created = await create();
    } catch (err) {
      if (!signIn || !(err instanceof AcpError) || err.code !== -32000)
        throw err;
      await a.acp.request("authenticate", { methodId: "oauth-personal" });
      created = await create();
    }
    const config = Array.isArray(created.configOptions)
      ? created.configOptions
      : [];
    sawConfig(config);
    return {
      acpSession: created.sessionId,
      setup: setupOf(cwd, mcpServers),
      sent: [],
      config,
    };
  }

  /**
   * Sets one of agy's options of `category` to `value`, else to the student's pick; without one,
   * or when agy does not offer it, it stays agy's own.
   */
  async function applyChoice(
    a: Agent,
    thread: Thread,
    category: string,
    want?: string,
  ): Promise<void> {
    const option = thread.config.find((o) => o.category === category);
    const value =
      option &&
      (want === undefined
        ? picked(option)
        : option.options?.some((o) => o.value === want)
          ? want
          : undefined);
    if (!option || !value || option.currentValue === value) return;
    try {
      const result = await a.acp.request<{ configOptions?: ConfigOption[] }>(
        "session/set_config_option",
        { sessionId: thread.acpSession, configId: option.id, value },
      );
      if (Array.isArray(result?.configOptions)) {
        thread.config = result.configOptions;
        sawConfig(thread.config);
      }
    } catch {
      // The value stays agy's own.
    }
  }

  function streamSimple(
    model: Model<string>,
    context: TranscriptContext,
    options?: SimpleStreamOptions,
  ): AssistantMessageEventStream {
    const stream = createAssistantMessageEventStream();
    const message: AssistantMessage = {
      role: "assistant",
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: zeroUsage(),
      stopReason: "stop",
      timestamp: Date.now(),
    };
    const fail = (reason: "error" | "aborted", text: string) => {
      message.stopReason = reason;
      message.errorMessage = text;
      stream.push({ type: "error", reason, error: message });
      stream.end();
    };

    void (async () => {
      const signal = options?.signal;
      const key = options?.sessionId ?? "";
      const messages = context.messages;
      const lastAssistant = messages.findLastIndex(
        (m) => m.role === "assistant",
      );
      const fresh = messages
        .slice(lastAssistant + 1)
        .filter((m) => m.role === "user");
      const users = messages.filter((m) => m.role === "user");
      const keys = users.map(keyOf);
      const cwd = deps.cwd();
      const mcpServers = deps.mcpServers?.() ?? [];

      let a: Agent;
      let image: boolean;
      try {
        a = start();
        ({ image } = await a.ready);
      } catch (err) {
        agent?.acp.close();
        const missing = err instanceof AcpError && /ENOENT/.test(err.message);
        fail("error", missing ? AGY_MISSING : errorText(err));
        return;
      }
      if (signal?.aborted) return fail("aborted", "aborted");

      let thread = threads.get(key);
      const continues =
        thread &&
        thread.setup === setupOf(cwd, mcpServers) &&
        thread.sent.length + fresh.length === keys.length &&
        thread.sent.every((k, i) => k === keys[i]);
      const prompt: unknown[] = [];
      try {
        if (!thread || !continues) {
          thread =
            (await takeSpare(setupOf(cwd, mcpServers))) ??
            (await newSession(a, cwd, mcpServers));
          threads.set(key, thread);
          const system = getCurrentSystemPrompt(messages);
          const history = transcript(messages.slice(0, lastAssistant + 1));
          let intro = "";
          if (system)
            intro += `<app_instructions>\nThe app's instructions follow. Its own tools reach you over MCP (server ai-calendar); for one they name that you do not have, use your own tools instead.\n\n${system}\n</app_instructions>\n\n`;
          if (history)
            intro += `<conversation_so_far>\n${history}\n</conversation_so_far>\n\n`;
          if (intro) prompt.push({ type: "text", text: intro });
        }
        for (const category of AGY_CHOICES)
          await applyChoice(a, thread, category);
        await applyChoice(a, thread, "mode", permission().mode);
      } catch (err) {
        fail("error", errorText(err));
        return;
      }
      for (const m of fresh) {
        prompt.push({ type: "text", text: textOf(m.content) });
        if (image)
          for (const img of imagesOf(m.content))
            prompt.push({
              type: "image",
              mimeType: img.mimeType,
              data: img.data,
            });
      }

      // The block being streamed: agy's words, or its thinking and tool steps.
      let open: { kind: "text" | "thinking"; index: number } | null = null;
      const closeBlock = () => {
        if (!open) return;
        const block = message.content[open.index]!;
        if (open.kind === "text" && block.type === "text")
          stream.push({
            type: "text_end",
            contentIndex: open.index,
            content: block.text,
            partial: message,
          });
        else if (block.type === "thinking")
          stream.push({
            type: "thinking_end",
            contentIndex: open.index,
            content: block.thinking,
            partial: message,
          });
        open = null;
      };
      const append = (kind: "text" | "thinking", delta: string) => {
        if (!delta) return;
        if (open?.kind !== kind) {
          closeBlock();
          const index = message.content.length;
          message.content.push(
            kind === "text"
              ? { type: "text", text: "" }
              : { type: "thinking", thinking: "" },
          );
          open = { kind, index };
          stream.push({
            type: kind === "text" ? "text_start" : "thinking_start",
            contentIndex: index,
            partial: message,
          });
        }
        const block = message.content[open.index]!;
        if (block.type === "text") block.text += delta;
        else if (block.type === "thinking") block.thinking += delta;
        stream.push({
          type: kind === "text" ? "text_delta" : "thinking_delta",
          contentIndex: open.index,
          delta,
          partial: message,
        });
      };

      // 停止 while the session was being made (a Google sign-in can take minutes) fires no
      // listener added after it.
      if (signal?.aborted) return fail("aborted", "aborted");
      const session = thread.acpSession;
      a.listeners.set(session, (update) => {
        const content = isObj(update.content) ? update.content : null;
        const text =
          content?.type === "text" && typeof content.text === "string"
            ? content.text
            : "";
        const kind = update.sessionUpdate;
        if (kind === "agent_message_chunk") append("text", text);
        else if (kind === "agent_thought_chunk") append("thinking", text);
        else if (kind === "tool_call" && typeof update.title === "string")
          append("thinking", `\n▸ ${update.title}\n`);
      });
      const cancel = () =>
        a.acp.notify("session/cancel", { sessionId: session });
      signal?.addEventListener("abort", cancel, { once: true });
      signals.set(session, signal);

      stream.push({ type: "start", partial: message });
      try {
        const result = await a.acp.request<{ stopReason?: string }>(
          "session/prompt",
          { sessionId: session, prompt },
        );
        closeBlock();
        if (result?.stopReason === "cancelled" || signal?.aborted) {
          fail("aborted", "aborted");
          return;
        }
        thread.sent = keys;
        message.stopReason =
          result?.stopReason === "max_tokens" ? "length" : "stop";
        stream.push({
          type: "done",
          reason: message.stopReason === "length" ? "length" : "stop",
          message,
        });
        stream.end();
      } catch (err) {
        closeBlock();
        // What agy has of this conversation is unknown now; the next call starts afresh.
        threads.delete(key);
        if (signal?.aborted) fail("aborted", "aborted");
        else fail("error", errorText(err));
      } finally {
        signal?.removeEventListener("abort", cancel);
        signals.delete(session);
        if (a.listeners.get(session)) a.listeners.delete(session);
      }
    })();
    return stream;
  }

  return {
    config: {
      name: "Antigravity",
      api: ANTIGRAVITY_API,
      baseUrl: "acp://agy",
      apiKey: "antigravity",
      streamSimple,
      models: [
        {
          type: "chat",
          id: ANTIGRAVITY_MODEL,
          name: "Antigravity",
          api: ANTIGRAVITY_API,
          reasoning: true,
          input: ["text", "image"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 1_000_000,
          maxTokens: 65_536,
        },
      ],
    },
    prepare: async (signIn) => {
      if (listed.length > 0 || spare) return;
      const a = start();
      const made = a.ready.then(() =>
        newSession(a, deps.cwd(), deps.mcpServers?.() ?? [], signIn),
      );
      // A failure shows when the student sends a message, which starts afresh.
      const mine = made.catch(() => null);
      spare = mine;
      if (!(await mine) && spare === mine) spare = null;
    },
    choices: () => [
      ...AGY_CHOICES.flatMap((category) => {
        const option = listed.find((o) => o.category === category);
        if (!option?.options) return [];
        const current =
          typeof option.currentValue === "string" ? option.currentValue : "";
        return [
          {
            category,
            value: picked(option) ?? current,
            options: option.options.map((o) => ({
              value: o.value,
              name: o.name ?? o.value,
              ...(o.description && { description: o.description }),
            })),
          },
        ];
      }),
      {
        category: "permission",
        value: permission().value,
        options: PERMISSIONS.map(({ value, name, description }) => ({
          value,
          name,
          description,
        })),
      },
    ],
    close: closeAgent,
  };
}

function errorText(err: unknown): string {
  if (err instanceof AcpError && err.code === -32000)
    return "Antigravity 需要登入 Google 帳號，請在跳出的瀏覽器完成登入後再試一次";
  return err instanceof Error ? err.message : String(err);
}
