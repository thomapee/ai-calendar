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
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgyQuota } from "../../shared/agent";
import { AcpError, startAcp, type AcpConnection } from "./acp";
import type { ModelRuntime } from "./pi";

type ProviderConfigInput = Parameters<ModelRuntime["registerProvider"]>[1];

/**
 * Google's Antigravity CLI as a Pi model: each model call is one prompt to `agy acp`, which runs
 * its own tools and answers on the student's own Google account. Pi keeps the conversation; agy
 * keeps a session per conversation, taken up again after a restart, and only gets the new messages.
 */
export const ANTIGRAVITY_PROVIDER = "antigravity";
export const ANTIGRAVITY_API = "antigravity-acp";
export const ANTIGRAVITY_MODEL = "antigravity";

export const AGY_MISSING = "找不到 Antigravity CLI，請按「安裝 Antigravity」";

/** How agy is started, and the settings file it reads at start (`settings.json`). */
export type Command = {
  command: string;
  args: string[];
  settings?: string;
  /** The arguments that print the account's quota as JSON; `usage --json` by default. */
  usage?: string[];
};

/** A question agy asks before it acts, with agy's own answers. */
export type PermissionRequest = {
  title: string;
  options: { id: string; name: string }[];
};

/**
 * The categories of agy's own options the student picks from, in the order they are set: its
 * model first, as the thinking levels offered may depend on it.
 */
export const AGY_CHOICES = ["model", "thought_level"] as const;

/**
 * agy's 權限: permission presets of Antigravity's own app, as agy's `toolPermission` setting
 * names them (its changelog: `request-review`, `always-proceed (turbo)`). ACP has no way to set
 * it; `agy acp` reads it from its settings file at start. Its Auto (`proceed-in-sandbox`) is left
 * out: it needs agy's terminal sandbox, which on Windows also refused writes in the 工作資料夾.
 */
export const PERMISSIONS = [
  {
    value: "request-review",
    name: "請求審核",
    description: "執行指令和修改檔案前先問你。",
  },
  {
    value: "always-proceed",
    name: "Turbo",
    description: "所有動作都直接執行，不受限制。",
  },
] as const;

/** agy's own default. */
const DEFAULT_PERMISSION = "request-review";

/** The code a reply's setup fails with on 停止. */
const ABORTED = -32800;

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
  /** agy's options became known or changed, or whether it is signed in did. */
  onOptions?: () => void;
  /** Keeps which agy session each conversation is in, for the next time the app runs. */
  sessions?: AgySessions;
};

/** The student messages an agy session has: how many, and a hash of them. */
type Sent = { count: number; digest: string };

/** A conversation's agy session and what it has of it. */
export type SavedSession = { acpSession: string; sent: Sent };

export type AgySessions = {
  get: (conversation: string) => Promise<SavedSession | null>;
  /** Null forgets it. */
  set: (conversation: string, saved: SavedSession | null) => void;
};

/**
 * agy's settings and logs for this app: a folder of its own under agy's (`--cli_dir_name`), so
 * the 權限 picked here leave the student's own agy as it is. The Google sign-in is shared.
 */
const AGY_DIR = "ai-calendar";

/** Where agy's installer puts it. */
function installedAgy(env: NodeJS.ProcessEnv): string | null {
  const local = env.LOCALAPPDATA;
  return local ? path.join(local, "agy", "bin", "agy.exe") : null;
}

/** The installed agy, else whatever `agy` the PATH finds, with this app's settings folder. */
export function agyCommand(
  env: NodeJS.ProcessEnv = process.env,
  home = os.homedir(),
): Command {
  const installed = installedAgy(env);
  return {
    command: installed && existsSync(installed) ? installed : "agy",
    args: ["acp", "--cli_dir_name", AGY_DIR],
    settings: path.join(
      home,
      ".gemini",
      "antigravity-cli",
      AGY_DIR,
      "settings.json",
    ),
  };
}

/**
 * Whether agy is installed: where its installer puts it, or on the PATH. Asked as the panel is
 * drawn, so `where.exe` runs without holding up the app.
 */
export async function agyInstalled(
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const installed = installedAgy(env);
  if (installed && existsSync(installed)) return true;
  return new Promise((resolve) => {
    execFile("where.exe", ["agy"], { env, windowsHide: true }, (err) => {
      resolve(!err);
    });
  });
}

/** The longest agy's installer may take; a download stuck on the school's network ends. */
const INSTALL_TIMEOUT_MS = 5 * 60_000;

/** agy's own installer, as its documentation gives it for Windows. */
export const AGY_INSTALL =
  "irm https://antigravity.google/cli/install.ps1 | iex";

/**
 * Runs agy's own installer (it downloads agy from Google, checks its SHA-512, puts it in
 * %LOCALAPPDATA%\\agy\\bin and adds that to the PATH); resolves once agy is there.
 */
export function installAgy(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        AGY_INSTALL,
      ],
      { stdio: ["ignore", "ignore", "pipe"], windowsHide: true },
    );
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    const timer = setTimeout(() => child.kill(), INSTALL_TIMEOUT_MS);
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      void agyInstalled().then((installed) => {
        if (code === 0 && installed) return resolve();
        const reason =
          stderr
            .trim()
            .split(/\r?\n/)
            .find((l) => l.trim()) ?? "";
        reject(new Error(reason || `the installer exited with ${code}`));
      });
    });
  });
}

/**
 * agy's own update, in the background: it checks for updates by itself only when its terminal app
 * is opened, which a student who has it for this app never does. It goes on if the app closes, and
 * the agy running stays as it is until it is next started.
 */
export function updateAgy(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(agyCommand().command, ["update"], {
      cwd: os.tmpdir(),
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`agy update: ${code}`)),
    );
  });
}

/**
 * Sets `toolPermission` in agy's settings file, keeping its other settings. A file it cannot read
 * (locked, or JSON with comments) throws and stays as it is: the settings in it are the student's.
 */
function writePermission(file: string, value: string): void {
  let text = "";
  try {
    // trim() also drops a BOM.
    text = readFileSync(file, "utf8").trim();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  const settings: unknown = text ? JSON.parse(text) : {};
  if (!isObj(settings)) throw new Error("agy's settings are not an object");
  if (settings.toolPermission === value) return;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify({ ...settings, toolPermission: value }, null, 2)}\n`,
  );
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
  sent: Sent;
  config: ConfigOption[];
};

type Update = { sessionUpdate?: string; [key: string]: unknown };

/** One prompt agy is on, or was; what it says is kept until a reply takes it. */
type Turn = {
  /** The student message it is of (`keyOf`). */
  key: string;
  waiting: Update[];
  take: ((update: Update) => void) | null;
  /** Aborted once agy has ended it, or is told to: its questions go with it. */
  over: AbortController;
  result: Promise<{ stopReason?: string }>;
};

/** What agy is doing in a conversation. */
type Work = {
  agent: Agent;
  session: string;
  /** Whether agy takes images. */
  image: boolean;
  /** The student messages agy has in it, by key. */
  keys: string[];
  /** The turn being shown, then those of messages sent meanwhile, which Pi has yet to deliver. */
  turns: Turn[];
  /** A message sent meanwhile was left to Pi: so are those after it, to keep their order. */
  left: boolean;
  /** Aborted, and made anew, when the student sends a message instead of answering agy. */
  asking: AbortController;
};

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
  keyText(textOf(m.content), imagesOf(m.content).length);
const keyText = (text: string, images: number): string =>
  `${text}\u0000${images}`;

/** A message as ACP's content blocks, with its images when agy takes them. */
const blocksOf = (
  text: string,
  image: boolean,
  images: readonly ImageContent[],
): unknown[] => [
  { type: "text", text },
  ...(image ? images : []).map((img) => ({
    type: "image",
    mimeType: img.mimeType,
    data: img.data,
  })),
];

function sentOf(keys: readonly string[]): Sent {
  const digest = createHash("sha256").update(JSON.stringify(keys));
  return { count: keys.length, digest: digest.digest("hex") };
}

/**
 * Whether the conversation is the one agy has, and more: the same student messages, and after
 * the last of them no reply of another model's, which agy has not seen.
 */
function goesOn(sent: Sent, messages: readonly Message[]): boolean {
  const users = messages.filter((m) => m.role === "user");
  if (
    users.length <= sent.count ||
    sentOf(users.slice(0, sent.count).map(keyOf)).digest !== sent.digest
  )
    return false;
  const last = users[sent.count - 1];
  return !messages
    .slice(last ? messages.indexOf(last) : 0)
    .some((m) => m.role === "assistant" && m.provider !== ANTIGRAVITY_PROVIDER);
}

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
 * Whether `text` is what Google's sign-in page shows to copy (`4/0A…`), or that page's whole
 * address: what the clipboard holds when the student comes back from it.
 */
export function isSignInCode(text: string): boolean {
  return /^(?:4\/[\w-]{10,}|https:\/\/antigravity\.google\/oauth-callback\?\S*code=\S+)$/.test(
    text.trim(),
  );
}

/** How long agy may take to hand Google the code and save the account. */
const SIGN_IN_TIMEOUT_MS = 60_000;

/** How long `agy usage` may take; it asks Google, about three seconds. */
const QUOTA_TIMEOUT_MS = 30_000;

/** The groups and limits in what `agy usage --json` prints. */
export function quotaOf(json: string, plan: string | null): AgyQuota {
  const isObj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const parsed: unknown = JSON.parse(json);
  const data =
    isObj(parsed) && isObj(parsed.command) && isObj(parsed.command.data)
      ? parsed.command.data
      : {};
  const groups = (Array.isArray(data.groups) ? data.groups : []).filter(isObj);
  return {
    plan,
    groups: groups.map((g) => ({
      name: typeof g.name === "string" ? g.name : "",
      limits: (Array.isArray(g.buckets) ? g.buckets : [])
        .filter(isObj)
        .filter((b) => typeof b.remaining_fraction === "number")
        .map((b) => ({
          window: typeof b.window === "string" ? b.window : "",
          remaining: b.remaining_fraction as number,
          resetsAt: typeof b.reset_time === "string" ? b.reset_time : null,
        })),
    })),
  };
}

/** agy's own sign-in, `agy acp --login`, waiting for the code Google's page shows. */
export type Login = {
  /** Google's sign-in link, once agy has printed it. */
  url: string | null;
  /** Resolves to the link; rejects when agy ends before printing it. */
  ready: Promise<string>;
  /** Gives agy the code (or the page's whole URL); resolves once agy has saved the account. */
  finish: (code: string) => Promise<void>;
  cancel: () => void;
};

/**
 * Starts agy's own sign-in. Asked over ACP instead, agy opens the browser itself, which on some
 * computers opens nothing and leaves agy waiting unseen; this way the app opens the link, and the
 * page Google lands on shows a code for the app to hand back.
 */
export function startLogin({ command, args }: Command, cwd: string): Login {
  const child = spawn(command, [...args, "--login"], {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  let out = "";
  const lastLine = () =>
    out
      .trim()
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .at(-1)
      ?.trim() ?? "";
  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
    child.once("error", () => resolve(null));
  });
  // agy may end before reading the code; writing to it then fails with EPIPE.
  child.stdin.on("error", () => undefined);
  child.stdout.setEncoding("utf8");
  child.stderr.resume();
  const login: Login = {
    url: null,
    ready: new Promise<string>((resolve, reject) => {
      child.stdout.on("data", (chunk: string) => {
        out += chunk;
        // Whole only once something follows it: a chunk may end within it.
        const link = /(https:\/\/accounts\.google\.com\/\S+)\s/.exec(out)?.[1];
        if (link && !login.url) {
          // Google asks which account first, so another one is as easy to pick.
          const url = new URL(link);
          url.searchParams.set("prompt", "select_account consent");
          login.url = url.toString();
          resolve(login.url);
        }
      });
      void exited.then(() =>
        reject(new Error(lastLine() || "agy ended before its sign-in link")),
      );
    }),
    finish: async (code) => {
      child.stdin.write(`${code.trim()}\n`);
      // On a network that hangs, agy would wait for good.
      const timer = setTimeout(() => child.kill(), SIGN_IN_TIMEOUT_MS);
      const ended = await exited;
      clearTimeout(timer);
      if (ended !== 0) throw new Error(lastLine() || "agy did not sign in");
    },
    cancel: () => {
      child.kill();
    },
  };
  login.ready.catch(() => undefined);
  return login;
}

/**
 * The Pi provider; `close` ends the agy process. agy lists its options only with a session, so
 * `prepare` starts one ahead of the first message, which then goes to it; `choices` are those
 * options, empty until then. agy signs in with Google only on 登入 Google: `signIn` starts agy's
 * own sign-in and gives Google's link to open, `finishSignIn` hands back the code the page shows.
 * Until then `signedOut` says so once agy has refused a session for it.
 */
export async function antigravityProvider(deps: AntigravityDeps): Promise<{
  config: ProviderConfigInput;
  prepare: () => Promise<void>;
  choices: () => Choice[];
  signedOut: () => boolean;
  signInUrl: () => string | null;
  signIn: () => Promise<string>;
  finishSignIn: (code: string) => Promise<void>;
  cancelSignIn: () => void;
  quota: () => Promise<AgyQuota>;
  steer: (
    conversation: string,
    text: string,
    images: readonly ImageContent[],
  ) => void;
  drop: (conversation: string) => void;
  close: () => Promise<void>;
}> {
  // ESM-only, and the main bundle is CommonJS (see loadPi).
  const { createAssistantMessageEventStream, getCurrentSystemPrompt } =
    await import("@earendil-works/pi-ai");
  const command = deps.command ?? (() => agyCommand());
  let agent: Agent | null = null;
  const threads = new Map<string, Thread>();
  /** What agy is doing, by conversation. */
  const works = new Map<string, Work>();
  /** The stop signal of the prompt running in each agy session. */
  const signals = new Map<string, AbortSignal | undefined>();
  /** agy's options as it last listed them. */
  let listed: ConfigOption[] = [];
  /** A session started ahead of the first message (`prepare`), for it to go to. */
  let spare: Promise<Thread | null> | null = null;
  /** agy refused a session for want of a Google account, and has not signed in since. */
  let signedOut = false;
  /** 登入 Google under way, waiting for the code. */
  let login: Login | null = null;
  /** The account's plan, as the last session told. */
  let plan: string | null = null;

  function setSignedOut(value: boolean): void {
    if (signedOut === value) return;
    signedOut = value;
    deps.onOptions?.();
  }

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

  /** Ends the agy process and forgets its sessions; resolves once the process is gone. */
  function closeAgent(): Promise<void> {
    const closing = agent?.acp.close();
    agent = null;
    threads.clear();
    works.clear();
    spare = null;
    return closing ?? Promise.resolve();
  }

  /** The agy process, started again when the app's tools or the 權限 changed since it started. */
  function start(): Agent {
    const now = started();
    if (agent?.started === now) return agent;
    if (agent) void closeAgent();
    const { command: exe, args, settings } = command();
    if (settings) {
      try {
        writePermission(settings, permission().value);
      } catch (err) {
        // agy starts on its own settings; its questions still reach the student.
        console.error("Writing agy's settings:", err);
      }
    }
    const acp = startAcp(exe, args, { cwd: deps.cwd() });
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
      works.clear();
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
    const once = given.find((o) => o.kind === "allow_once")?.optionId;
    const mcp = mcpToolOf(call);
    if (typeof once === "string" && mcp && deps.ownTool?.(mcp.server, mcp.tool))
      return { outcome: { outcome: "selected", optionId: once } };
    const session =
      typeof params.sessionId === "string" ? params.sessionId : "";
    // The question is over with the student's 停止, a message sent instead of an answer, and the
    // turn it came in.
    const work = [...works.values()].find((w) => w.session === session);
    const ends = [
      signals.get(session),
      work?.asking.signal,
      work && currentOf(work)?.over.signal,
    ].filter((s) => s !== undefined);
    const picked =
      deps.askPermission && options.length > 0
        ? await deps.askPermission(
            {
              title: typeof call.title === "string" ? call.title : "",
              options,
            },
            AbortSignal.any(ends),
          )
        : null;
    return picked !== null && options.some((o) => o.id === picked)
      ? { outcome: { outcome: "selected", optionId: picked } }
      : { outcome: { outcome: "cancelled" } };
  }

  /**
   * A new agy session in `cwd`, or `resume`, one it has; when agy has no Google account, fails and
   * says it is signed out.
   */
  async function newSession(
    a: Agent,
    cwd: string,
    mcpServers: unknown[],
    resume?: SavedSession,
  ): Promise<Thread> {
    type Created = {
      sessionId: string;
      configOptions?: ConfigOption[];
      _meta?: { antigravity?: { tier?: { name?: unknown } } };
    };
    let created: Created;
    try {
      created = resume
        ? await a.acp.request<Created>("session/resume", {
            sessionId: resume.acpSession,
            cwd,
            mcpServers,
          })
        : await a.acp.request<Created>("session/new", { cwd, mcpServers });
    } catch (err) {
      if (err instanceof AcpError && err.code === -32000) setSignedOut(true);
      throw err;
    }
    setSignedOut(false);
    const tier = created._meta?.antigravity?.tier?.name;
    if (typeof tier === "string") plan = tier;
    const config = Array.isArray(created.configOptions)
      ? created.configOptions
      : [];
    sawConfig(config);
    return {
      acpSession: resume?.acpSession ?? created.sessionId,
      setup: setupOf(cwd, mcpServers),
      sent: resume?.sent ?? sentOf([]),
      config,
    };
  }

  /** The agy session a conversation was in before agy last started, when agy still has it. */
  async function savedThread(
    a: Agent,
    conversation: string,
    messages: readonly Message[],
    cwd: string,
    mcpServers: unknown[],
  ): Promise<Thread | null> {
    const saved = await deps.sessions?.get(conversation);
    if (!saved || !goesOn(saved.sent, messages)) return null;
    try {
      return await newSession(a, cwd, mcpServers, saved);
    } catch (err) {
      // Signed out, a new session fails as well; one agy no longer has is made anew.
      if (signedOut) throw err;
      return null;
    }
  }

  /** What agy has of the conversation is unknown or not what Pi has: its next call starts afresh. */
  function forget(conversation: string): void {
    threads.delete(conversation);
    deps.sessions?.set(conversation, null);
  }

  /** agy has these student messages of the conversation, and what it did for them. */
  function remember(
    conversation: string,
    thread: Thread,
    keys: readonly string[],
  ): void {
    thread.sent = sentOf(keys);
    threads.set(conversation, thread);
    const { acpSession, sent } = thread;
    deps.sessions?.set(conversation, { acpSession, sent });
  }

  /** The turn agy is on: the oldest it has not ended. */
  const currentOf = (work: Work): Turn | undefined =>
    work.turns.find((t) => !t.over.signal.aborted);

  /** Sends agy a prompt; what it says goes to the turn it is on. */
  function send(work: Work, key: string, prompt: unknown[]): void {
    const { agent: a, session, turns } = work;
    const over = new AbortController();
    const turn: Turn = {
      key,
      waiting: [],
      take: null,
      over,
      result: a.acp.request(
        "session/prompt",
        { sessionId: session, prompt },
        () => over.abort(),
      ),
    };
    turn.result.catch(() => undefined);
    turns.push(turn);
    a.listeners.set(session, (update) => {
      const to = currentOf(work) ?? turns.at(-1);
      if (to?.take) to.take(update);
      else to?.waiting.push(update);
    });
  }

  /** The turn is over; without another, agy is done in the conversation. */
  function finish(conversation: string, work: Work, turn: Turn): void {
    work.turns.splice(work.turns.indexOf(turn), 1);
    if (work.turns.length > 0) return;
    if (works.get(conversation) === work) works.delete(conversation);
    work.agent.listeners.delete(work.session);
    signals.delete(work.session);
  }

  /** Stops agy on messages sent while it worked that Pi will not deliver. */
  function drop(conversation: string): void {
    const work = works.get(conversation);
    if (!work) return;
    works.delete(conversation);
    work.agent.acp.notify("session/cancel", { sessionId: work.session });
    for (const turn of work.turns) turn.over.abort();
    work.agent.listeners.delete(work.session);
    signals.delete(work.session);
    forget(conversation);
  }

  /** Sets one of agy's options to the student's pick; without one it stays agy's own. */
  async function applyChoice(
    a: Agent,
    thread: Thread,
    category: string,
  ): Promise<void> {
    const option = thread.config.find((o) => o.category === category);
    const value = option && picked(option);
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
      const users = messages.filter((m) => m.role === "user");
      const keys = users.map(keyOf);
      const cwd = deps.cwd();
      const mcpServers = deps.mcpServers?.() ?? [];

      // 停止 while agy starts or makes the session (a Google sign-in can take minutes, or never
      // end when the student closes the browser) ends the reply at once; agy's work goes on.
      const stopped = new Promise<never>((_, reject) => {
        const abort = () => reject(new AcpError("aborted", ABORTED));
        if (signal?.aborted) abort();
        else signal?.addEventListener("abort", abort, { once: true });
      });
      stopped.catch(() => undefined);
      const orStop = <T>(work: Promise<T>): Promise<T> => {
        work.catch(() => undefined);
        return Promise.race([work, stopped]);
      };
      const isStop = (err: unknown) =>
        err instanceof AcpError && err.code === ABORTED;

      let a: Agent;
      let image: boolean;
      try {
        a = start();
        ({ image } = await orStop(a.ready));
      } catch (err) {
        if (isStop(err)) return fail("aborted", "aborted");
        void agent?.acp.close();
        const missing = err instanceof AcpError && /ENOENT/.test(err.message);
        fail("error", missing ? AGY_MISSING : errorText(err));
        return;
      }
      if (signal?.aborted) return fail("aborted", "aborted");

      let thread = threads.get(key);
      const setup = setupOf(cwd, mcpServers);
      if (thread?.setup !== setup || !goesOn(thread.sent, messages))
        thread = undefined;
      /** The student messages agy does not have yet. */
      let fresh = users.slice(thread?.sent.count);
      // Messages agy got as it worked (`steer`) are under way in it: this shows what comes of them.
      let work = works.get(key);
      const under =
        thread !== undefined &&
        work !== undefined &&
        fresh.every((m, i) => work?.turns[i]?.key === keyOf(m));
      if (work && !under) {
        drop(key);
        work = undefined;
        thread = undefined;
      }
      const prompt: unknown[] = [];
      try {
        if (!thread) {
          thread =
            (await orStop(savedThread(a, key, messages, cwd, mcpServers))) ??
            undefined;
          if (thread) fresh = users.slice(thread.sent.count);
        }
        if (!thread) {
          fresh = messages
            .slice(lastAssistant + 1)
            .filter((m) => m.role === "user");
          thread =
            (await orStop(takeSpare(setup))) ??
            (await orStop(newSession(a, cwd, mcpServers)));
          const system = getCurrentSystemPrompt(messages);
          const history = transcript(messages.slice(0, lastAssistant + 1));
          let intro = "";
          if (system)
            intro += `<app_instructions>\nThe app's instructions follow. Its own tools reach you over MCP (server ai-calendar); for one they name that you do not have, use your own tools instead.\n\n${system}\n</app_instructions>\n\n`;
          if (history)
            intro += `<conversation_so_far>\n${history}\n</conversation_so_far>\n\n`;
          if (intro) prompt.push({ type: "text", text: intro });
        }
        if (!work)
          for (const category of AGY_CHOICES)
            await orStop(applyChoice(a, thread, category));
      } catch (err) {
        if (isStop(err)) return fail("aborted", "aborted");
        fail("error", errorText(err));
        return;
      }
      for (const m of fresh)
        prompt.push(...blocksOf(textOf(m.content), image, imagesOf(m.content)));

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

      if (signal?.aborted) return fail("aborted", "aborted");
      const session = thread.acpSession;
      const onUpdate = (update: Update) => {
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
      };
      const cancel = () =>
        a.acp.notify("session/cancel", { sessionId: session });
      signal?.addEventListener("abort", cancel, { once: true });
      signals.set(session, signal);

      stream.push({ type: "start", partial: message });
      if (!work) {
        work = {
          agent: a,
          session,
          image,
          keys,
          turns: [],
          left: false,
          asking: new AbortController(),
        };
        works.set(key, work);
        send(work, keys.at(-1) ?? "", prompt);
      }
      work.keys = keys;
      const doing = work;
      const shown = under ? doing.turns.slice(0, fresh.length) : doing.turns;
      try {
        let result: { stopReason?: string } = {};
        for (const turn of [...shown]) {
          turn.take = onUpdate;
          for (const update of turn.waiting.splice(0)) onUpdate(update);
          try {
            result = await turn.result;
          } finally {
            finish(key, doing, turn);
          }
        }
        closeBlock();
        if (result?.stopReason === "cancelled" || signal?.aborted) {
          // agy keeps what it did of the stopped turn, so the next message goes on from there; not
          // from messages sent meanwhile, which Pi drops.
          if (doing.turns.length > 0) drop(key);
          else remember(key, thread, keys);
          fail("aborted", "aborted");
          return;
        }
        remember(key, thread, keys);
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
        drop(key);
        forget(key);
        if (signal?.aborted) fail("aborted", "aborted");
        else fail("error", errorText(err));
      } finally {
        signal?.removeEventListener("abort", cancel);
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
    prepare: async () => {
      const before = agent;
      const a = start();
      // The same agy has its options listed, and makes a new session at once.
      if (a === before && (listed.length > 0 || spare)) return;
      const made = a.ready.then(() =>
        newSession(a, deps.cwd(), deps.mcpServers?.() ?? []),
      );
      // A failure shows when the student sends a message, which starts afresh.
      const mine = made.catch(() => null);
      spare = mine;
      if (!(await mine) && spare === mine) spare = null;
    },
    /**
     * A message sent while agy works in a conversation: agy takes it in at its next step, ending
     * the turn it is on and going on with this one, as Pi then delivers the message.
     */
    steer: (conversation, text, images) => {
      const work = works.get(conversation);
      if (!work || work.left) return;
      const key = keyText(text, images.length);
      // The same words as an earlier message could be that one, delivered already.
      if (work.keys.includes(key)) {
        work.left = true;
        return;
      }
      work.keys = [...work.keys, key];
      send(work, key, blocksOf(text, work.image, images));
      // agy takes nothing in while it waits for an answer: the message is one, and not a yes.
      work.asking.abort();
      work.asking = new AbortController();
    },
    drop,
    signedOut: () => signedOut,
    signInUrl: () => login?.url ?? null,
    /** Starts agy's sign-in, ending one that waits (its page closed or lost); resolves to the link. */
    signIn: async () => {
      login?.cancel();
      const mine = startLogin(command(), deps.cwd());
      login = mine;
      try {
        await mine.ready;
      } catch (err) {
        if (login === mine) login = null;
        throw err;
      } finally {
        deps.onOptions?.();
      }
      return mine.ready;
    },
    /**
     * Hands agy the code from Google's page. Either way the sign-in is over: a wrong or old code
     * needs a new one.
     */
    finishSignIn: async (code) => {
      const mine = login;
      if (!mine) throw new Error("no sign-in under way");
      try {
        await mine.finish(code);
      } finally {
        if (login === mine) login = null;
        deps.onOptions?.();
      }
      // The agy that refused a session, or has the other account, reads it only when it starts
      // again.
      await closeAgent();
      plan = null;
      setSignedOut(false);
    },
    /** Ends a sign-in that waits, such as 切換 Google 帳號 thought better of. */
    cancelSignIn: () => {
      login?.cancel();
      login = null;
      deps.onOptions?.();
    },
    /** The account's quota, as `agy usage` tells it. */
    quota: async () => {
      const { command: exe, usage = ["usage", "--json"] } = command();
      const out = await new Promise<string>((resolve, reject) => {
        execFile(
          exe,
          usage,
          {
            cwd: deps.cwd(),
            windowsHide: true,
            timeout: QUOTA_TIMEOUT_MS,
            maxBuffer: 1 << 20,
          },
          (err, stdout) => {
            if (err) reject(new Error(err.message));
            else resolve(stdout);
          },
        );
      });
      return quotaOf(out, plan);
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
    close: async () => {
      login?.cancel();
      login = null;
      await closeAgent();
    },
  };
}

/**
 * The MCP server and tool a call agy asks about is of: a tool looked up when needed comes as
 * `call_mcp_tool` with them in its input, one loaded at once (`antigravity/alwaysLoad`) under its
 * own name, `mcp_<server>_<tool>`.
 */
function mcpToolOf(
  call: Record<string, unknown>,
): { server: string; tool: string } | null {
  const input = isObj(call.rawInput) ? call.rawInput : {};
  // Any other tool's input is the model's to fill: it says nothing of which tool runs.
  if (
    call.name === "call_mcp_tool" &&
    typeof input.ServerName === "string" &&
    typeof input.ToolName === "string"
  )
    return { server: input.ServerName, tool: input.ToolName };
  const named =
    typeof call.name === "string" ? /^mcp_(.+?)_(.+)$/.exec(call.name) : null;
  return named ? { server: named[1]!, tool: named[2]! } : null;
}

function errorText(err: unknown): string {
  if (err instanceof AcpError && err.code === -32000)
    return "Antigravity 還沒登入，請按「登入 Google」";
  // Its process ended, closed by the app or on its own.
  if (err instanceof AcpError && err.code === -32099)
    return "Antigravity 意外結束，請再試一次";
  return err instanceof Error ? err.message : String(err);
}
