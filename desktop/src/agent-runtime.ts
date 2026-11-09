import { app, type BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import { startAgentApprovalHost } from "./agent-approval";
import type { ApprovalHost } from "./approval-host";
import type { ApprovalTestHook } from "./approval-test-hook";
import { WELCOME_NOTICE_VERSION, ensureHomeSeed } from "./dsh/home-seed";
import { buildDshLaunch } from "./dsh/launch";
import { connectDsh } from "./dsh/rpc";
import {
  DshSupervisor,
  killTree,
  spawnDsh,
  type DshStatus,
} from "./dsh/supervisor";
import type { Log } from "./log";
import { freePort, type ServerHandle } from "./server-host";
import { ensureWorkspace, workspaceLayoutError } from "./workspace";

/** What the agent tab is told (`planner:agent:status`); dsh's URL stays in main. */
export type AgentStatusPayload = {
  state: DshStatus["state"];
  elapsedS?: number;
  settingsWritable: boolean;
};

export type AgentRuntime = {
  supervisor: DshSupervisor;
  payload(): AgentStatusPayload;
  stop(): Promise<void>;
};

/** The staged dsh, its Node, and the overlay/seed/plugins folder (electron-builder.yml). */
function dshPaths() {
  if (app.isPackaged) {
    const res = process.resourcesPath;
    return {
      nodeExe: path.join(res, "node", "node.exe"),
      dshRoot: path.join(res, "dsh"),
      configDir: path.join(res, "dsh-config"),
    };
  }
  const desktop = path.join(__dirname, "..");
  return {
    nodeExe: path.join(desktop, "build", "node", "node.exe"),
    dshRoot: path.join(desktop, "build", "dsh"),
    configDir: path.join(desktop, "resources", "dsh"),
  };
}

function nativeDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  return fs.realpathSync.native(dir);
}

/**
 * Starts the agent runtime: the approval host, the workspace and the dsh supervisor. Called on
 * the first `planner:agent:open`, never at app launch.
 */
export async function startAgentRuntime(opts: {
  log: Log;
  server: ServerHandle;
  getWindow: () => BrowserWindow | null;
  push: (payload: AgentStatusPayload) => void;
  /** Every status change, with dsh's URL when ready; for the agent view in main only. */
  onStatus?: (status: DshStatus) => void;
  /** Desktop test hooks only: answers approval dialogs (ruling R12). */
  approvalTestHook?: ApprovalTestHook;
}): Promise<AgentRuntime> {
  const paths = dshPaths();
  const userData = nativeDir(app.getPath("userData"));
  const dshHome = nativeDir(path.join(userData, "dsh-home"));
  const agentsHome = nativeDir(path.join(userData, "dsh-agents"));
  const dshCwd = nativeDir(path.join(userData, "dsh-cwd"));
  const bootedMarker = path.join(dshHome, ".planner-booted");
  ensureHomeSeed(
    dshHome,
    fs.readFileSync(path.join(paths.configDir, "home-seed.patch.yml"), "utf8"),
  );
  const workspace = ensureWorkspace(app.getPath("documents"));
  const layoutError = workspaceLayoutError(workspace, [userData, dshHome]);
  if (layoutError) throw new Error(layoutError);

  let supervisor: DshSupervisor | null = null;
  const host: ApprovalHost = await startAgentApprovalHost({
    log: opts.log,
    getWindow: opts.getWindow,
    onHello: ({ instance }) => supervisor?.hello(instance),
    testHook: opts.approvalTestHook,
  });

  const payload = (): AgentStatusPayload => {
    const s = supervisor!.status();
    return s.state === "starting"
      ? {
          state: s.state,
          elapsedS: Math.floor((Date.now() - s.startedAt) / 1000),
          settingsWritable: s.settingsWritable,
        }
      : { state: s.state, settingsWritable: s.settingsWritable };
  };
  // While starting, the tab shows the seconds elapsed: push once a second.
  let ticker: ReturnType<typeof setInterval> | null = null;
  const onChange = (status: DshStatus) => {
    if (status.state === "starting") {
      ticker ??= setInterval(() => opts.push(payload()), 1000);
    } else if (ticker) {
      clearInterval(ticker);
      ticker = null;
    }
    opts.onStatus?.(status);
    opts.push(payload());
  };

  supervisor = new DshSupervisor({
    prepare: async (gateInstance) => {
      const port = await freePort();
      const launch = buildDshLaunch({
        nodeExe: paths.nodeExe,
        binJs: path.join(
          paths.dshRoot,
          "node_modules",
          "@deepseek-ai",
          "dsh",
          "lib",
          "bin.js",
        ),
        overlay: path.join(paths.configDir, "planner.patch.yml"),
        home: dshHome,
        agentsHome,
        cwd: dshCwd,
        port,
        llmBase: `${opts.server.origin}/llm`,
        proxyToken: opts.server.proxyToken,
        mcpUrl: `${opts.server.origin}/mcp`,
        mcpToken: opts.server.mcpToken,
        hostUrl: host.url,
        hostToken: host.token,
        workspace,
        protectedDirs: [userData, dshHome],
        baseEnv: process.env,
        gateInstance,
      });
      return { launch, port };
    },
    spawn: spawnDsh,
    kill: killTree,
    connect: (url) => connectDsh(url),
    workspace,
    welcomeVersion: WELCOME_NOTICE_VERSION,
    isFirstBoot: () => !fs.existsSync(bootedMarker),
    markBooted: () => {
      try {
        fs.writeFileSync(bootedMarker, "");
      } catch (error) {
        opts.log.write(`could not write ${bootedMarker}: ${String(error)}`);
      }
    },
    onChange,
    log: (line) => opts.log.write(line),
    addSecret: (secret) => opts.log.addSecret(secret),
  });
  supervisor.start();

  return {
    supervisor,
    payload,
    stop: async () => {
      if (ticker) clearInterval(ticker);
      ticker = null;
      supervisor.stop();
      await host.stop();
    },
  };
}
