import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { methodNotFound } from "./gemini/acp";
import { Conversation } from "./gemini/conversation";
import { writeGeminiHome } from "./gemini/home";
import { throttle } from "./gemini/ipc";
import { killStale, killTree, processImagePath } from "./gemini/kill";
import { buildGeminiLaunch } from "./gemini/launch";
import { agentDirs, geminiPaths, type AgentDirs } from "./gemini/paths";
import { decidePermission, type PermissionContext } from "./gemini/permissions";
import { quarantineWorkspaceConfig } from "./gemini/quarantine";
import type { AgentSnapshot } from "./gemini/snapshot";
import {
  GeminiSupervisor,
  spawnGemini,
  type RuntimeStatus,
} from "./gemini/supervisor";
import type { Log } from "./log";
import type { ServerHandle } from "./server-host";
import { ensureWorkspace, workspaceLayoutError } from "./workspace";

export type AgentRuntime = {
  supervisor: GeminiSupervisor;
  conversation: Conversation;
  /** What the AI 代理 tab draws now. */
  snapshot(): AgentSnapshot;
  /** The running Gemini CLI's PID (desktop test hooks only). */
  pid(): number | null;
  dirs: AgentDirs;
  stop(): Promise<void>;
};

/** The tab's view before the runtime exists (no key yet, or a start that failed). */
export function emptySnapshot(
  keySet: boolean,
  state: RuntimeStatus["state"] = "idle",
): AgentSnapshot {
  return {
    keySet,
    runtime: { state },
    turn: { state: "idle" },
    entries: [],
  };
}

function nativeDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  return fs.realpathSync.native(dir);
}

/** The native real path of a folder the app ships; as written when it is missing. */
function realOrAsIs(dir: string): string {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return path.resolve(dir);
  }
}

/** 桌面, 文件 and 下載 that exist, as native real paths. */
function includedFolders(): string[] {
  const out: string[] = [];
  for (const name of ["desktop", "documents", "downloads"] as const) {
    try {
      out.push(fs.realpathSync.native(app.getPath(name)));
    } catch {
      // A missing folder only means writes there are refused as outside.
    }
  }
  return out;
}

/**
 * Builds the agent runtime (workspace, Gemini home, supervisor, conversation) without starting
 * Gemini CLI: `planner:agent:open` starts it, after the notice and with a key.
 */
export function createAgentRuntime(opts: {
  log: Log;
  server: ServerHandle;
  keySet: () => boolean;
  push: (snapshot: AgentSnapshot) => void;
}): AgentRuntime {
  const log = (line: string) => opts.log.write(line);
  const paths = geminiPaths({
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    desktopDir: path.join(__dirname, ".."),
  });
  const userData = nativeDir(app.getPath("userData"));
  const dirs = agentDirs(userData);
  for (const dir of [dirs.home, dirs.tmp, dirs.quarantine]) nativeDir(dir);
  const protectedDirs = [userData, ...paths.codeDirs.map(realOrAsIs)];
  const workspace = ensureWorkspace(app.getPath("documents"));
  const layoutError = workspaceLayoutError(workspace, protectedDirs);
  if (layoutError) throw new Error(layoutError);
  const includeDirs = includedFolders();
  const ctx: PermissionContext = {
    workspace,
    includedDirs: includeDirs,
    protectedDirs,
    env: {},
  };

  /** A `.gemini` moved at launch: the next session shows the quarantined notice. */
  let quarantinedAtLaunch = false;
  const quarantine = (): boolean => {
    const { moved } = quarantineWorkspaceConfig(
      workspace,
      dirs.quarantine,
      new Date(),
    );
    for (const dest of moved)
      log(`agent: moved the workspace .gemini to ${dest}`);
    return moved.length > 0;
  };

  let pid: number | null = null;
  const push = throttle(opts.push);
  const snapshot = (): AgentSnapshot => {
    const s = supervisor.status();
    const { turn, entries } = conversation.state();
    return {
      keySet: opts.keySet(),
      runtime: {
        state: s.state,
        ...(s.state === "starting" && s.startedAt !== undefined
          ? {
              elapsedS: Math.max(
                0,
                Math.floor((Date.now() - s.startedAt) / 1000),
              ),
            }
          : {}),
        ...(s.error ? { error: s.error } : {}),
      },
      turn,
      entries,
    };
  };

  // While starting or running, the tab shows seconds: a tick once a second.
  let ticker: ReturnType<typeof setInterval> | null = null;
  const syncTicker = () => {
    const busy =
      supervisor.status().state === "starting" ||
      conversation.state().turn.state === "running";
    if (busy && !ticker) {
      ticker = setInterval(() => {
        if (conversation.state().turn.state === "running") conversation.tick();
        else push(snapshot());
      }, 1000);
    } else if (!busy && ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  };

  let lastState: RuntimeStatus["state"] = "idle";
  const supervisor: GeminiSupervisor = new GeminiSupervisor({
    prepare: () => {
      killStale(dirs.pidFile, paths.nodeExe, processImagePath);
      writeGeminiHome(dirs);
      // Workspace settings load at process start, so the check runs before every spawn.
      if (quarantine()) quarantinedAtLaunch = true;
      const launch = buildGeminiLaunch({
        paths,
        dirs,
        workspace,
        includeDirs,
        baseEnv: process.env,
        log,
      });
      ctx.env = launch.env;
      return Promise.resolve(launch);
    },
    spawn: (launch) => {
      const child = spawnGemini(launch);
      pid = child.pid ?? null;
      return child;
    },
    kill: killTree,
    proxy: {
      baseUrl: `${opts.server.origin}/llm`,
      token: opts.server.proxyToken,
    },
    pidFile: dirs.pidFile,
    onRequest: (method, params) => {
      if (method !== "session/request_permission")
        return Promise.reject(methodNotFound(method));
      return conversation.handlePermission(params);
    },
    onNotification: (method, params) => {
      if (method === "session/update") conversation.handleUpdate(params);
    },
    onChange: (status) => {
      // A ready runtime that went away took its session with it.
      if (
        lastState === "ready" &&
        status.state !== "ready" &&
        status.state !== "idle"
      )
        conversation.runtimeRestarted();
      lastState = status.state;
      if (status.state === "idle") pid = null;
      syncTicker();
      push(snapshot());
    },
    log,
  });
  const conversation: Conversation = new Conversation({
    connection: () => supervisor.connection(),
    mcp: { url: `${opts.server.origin}/mcp`, token: opts.server.mcpToken },
    workspace,
    beforeSession: () => {
      const moved = quarantine() || quarantinedAtLaunch;
      quarantinedAtLaunch = false;
      return Promise.resolve(moved ? "quarantined" : null);
    },
    decide: (toolCall) => {
      const decision = decidePermission(toolCall, ctx);
      const kind = (toolCall as { kind?: unknown } | null)?.kind;
      log(
        `agent permission: ${typeof kind === "string" ? kind.slice(0, 20) : "?"} → ${decision.action}${decision.action === "refuse" ? ` (${decision.reason})` : ""}`,
      );
      return decision;
    },
    onChange: () => {
      syncTicker();
      push(snapshot());
    },
    log,
  });

  return {
    supervisor,
    conversation,
    snapshot,
    pid: () => pid,
    dirs,
    stop: async () => {
      if (ticker) clearInterval(ticker);
      ticker = null;
      await supervisor.stop();
    },
  };
}
