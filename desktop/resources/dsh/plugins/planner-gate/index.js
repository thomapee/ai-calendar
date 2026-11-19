// planner-gate: the dsh host plugin that makes the agent ask the student (plan G2, research §1).
// It is the only approval enforcer, so every path that cannot reach the approval host refuses.
//  - tools/pre-execute: asks for pwsh, workflow, job_*, other tools that can write or run code,
//    and writes outside the workspace; refuses web_fetch to private hosts.
//  - approval/request: the terminal answerer. It asks Electron's approval host over HTTP.
//  - llm/stream: Simplified replies become Traditional (plan G5).
// No dsh imports: it uses only the injected services and the events they declare.
import { readFileSync } from "node:fs";
import { resolveTarget } from "./lib/paths.js";
import {
  decide,
  isExecutorTool,
  isEscalation,
  loadsAsInstructions,
  sessionKeys,
  touchesProtected,
} from "./lib/policy.js";
import { checkFetchUrl } from "./lib/private-host.js";
import { toTraditional } from "./lib/zh-guard.js";

export const name = "planner-gate";
export const inject = ["tools", "approval"];

const VERSION = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
).version;

/**
 * Removed from `process.env` at apply, before any tool runs. dsh resolves its model key from
 * the launch snapshot taken at boot, not from `process.env`, so the proxy token can go too.
 * `PLANNER_MCP_TOKEN` stays: the overlay's `!!js` header expression for the MCP row is
 * evaluated whenever that row's fiber resolves its config, which is not ordered after this
 * plugin's apply. dsh's own child-env scrub drops every name containing TOKEN or KEY anyway.
 */
const SCRUBBED_ENV = ["PLANNER_HOST_TOKEN", "DEEPSEEK_API_KEY"];
const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;
const HELLO_TIMEOUT_MS = 10 * 1000;
/** The host caps bodies at 64 KB; long argument strings are cut to stay under it. */
const MAX_ARG_CHARS = 8 * 1024;
const MAX_BODY_BYTES = 60 * 1024;
const MAX_RECORDED_CALLS = 256;
/** Our own asks carry this reason prefix; dsh's sandbox escalation carries the other. */
const GATE_REASON = "planner-gate:";
const ESCALATION_REASON = "escalate sandbox to ";

/**
 * The first launch secret this module saw. dsh re-evaluates the overlay's `!!js` config when it
 * restarts the plugin, after the token is gone from `process.env`; the restarted apply reuses it.
 * @type {{ hostUrl: string, hostToken: string } | undefined}
 */
let launchSecret;

function parseDirs(value) {
  try {
    const dirs = typeof value === "string" ? JSON.parse(value) : value;
    if (
      Array.isArray(dirs) &&
      dirs.every((d) => typeof d === "string" && d !== "")
    )
      return dirs;
  } catch {
    // fall through: unknown list
  }
  return null;
}

function readConfig(config) {
  const hostUrl =
    typeof config.hostUrl === "string"
      ? config.hostUrl.replace(/\/+$/, "")
      : "";
  let hostToken = typeof config.hostToken === "string" ? config.hostToken : "";
  if (hostUrl && hostToken) launchSecret = { hostUrl, hostToken };
  else if (hostUrl && launchSecret?.hostUrl === hostUrl)
    hostToken = launchSecret.hostToken;
  const workspace =
    typeof config.workspaceDir === "string" && config.workspaceDir !== ""
      ? resolveTarget(config.workspaceDir, process.cwd())
      : null;
  const dirs = parseDirs(config.protectedDirs)?.map((d) =>
    resolveTarget(d, process.cwd()),
  );
  return {
    hostUrl,
    hostToken,
    workspaceDir: workspace ?? undefined, // none: every write asks
    protectedDirs: dirs && !dirs.includes(null) ? dirs : null, // unknown: all protected
  };
}

function scrubEnv() {
  const names = new Set(SCRUBBED_ENV);
  for (const key of Object.keys(process.env))
    if (names.has(key.toUpperCase())) delete process.env[key];
}

/** Arguments for the host, with long strings cut so the body stays under the host's cap. */
function boundedArgs(args) {
  let truncated = false;
  const cut = (v) => {
    if (typeof v === "string" && v.length > MAX_ARG_CHARS) {
      truncated = true;
      return `${v.slice(0, MAX_ARG_CHARS)}…[已截斷 ${v.length - MAX_ARG_CHARS} 字]`;
    }
    if (Array.isArray(v)) return v.map(cut);
    if (v && typeof v === "object")
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x)]));
    return v;
  };
  const out = cut(args);
  if (Buffer.byteLength(JSON.stringify(out ?? null)) > MAX_BODY_BYTES)
    return { args: null, truncated: true };
  return { args: out, truncated };
}

/** The localized prompt dsh records with the ask. Students read zh-Hant in both zh keys. */
function displayReason(toolName, kind, instructions) {
  const zh =
    kind === "escalation"
      ? "在沙箱外執行（可以動到工作區以外的地方）"
      : toolName === "pwsh" || toolName === "bash"
        ? "執行指令"
        : instructions
          ? "寫入 AI 代理會自動讀取的檔案"
          : ["write", "edit", "apply_patch"].includes(toolName)
            ? "寫入工作區以外的檔案"
            : `執行工具：${toolName}`;
  const en =
    kind === "escalation"
      ? `Run ${toolName} outside the sandbox`
      : `Allow ${toolName}`;
  return { en, zh, "zh-tw": zh, "zh-TW": zh };
}

export function apply(ctx, config = {}) {
  const settings = readConfig(config);
  scrubEnv();
  const host = settings.hostUrl && settings.hostToken ? settings : undefined;
  /** `${sessionId}\0${callId}` → what pre-execute saw and decided. */
  const calls = new Map();
  /** sessionId → allow-list keys from `allow-session` answers. */
  const sessionAllow = new Map();

  const warn = (message) => {
    try {
      ctx.logger?.warn?.(`planner-gate: ${message}`);
    } catch {
      // logging must never break a decision
    }
  };

  const post = async (path, body, signal) => {
    const res = await fetch(`${host.hostUrl}${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${host.hostToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) throw new Error(`approval host answered ${res.status}`);
    return res;
  };

  const callKey = (sessionId, callId) => `${sessionId}\0${String(callId)}`;
  const policyContext = (agent) => {
    // The directory dsh's fs tools resolve against. Unknown means unknown: relative targets
    // then cannot be placed and ask, rather than being assumed to be in the workspace.
    let cwd;
    try {
      cwd = agent && ctx.get("workingDirectory")?.get(agent.session);
    } catch {
      cwd = undefined;
    }
    return {
      workspaceDir: settings.workspaceDir,
      protectedDirs: settings.protectedDirs,
      cwd: typeof cwd === "string" && cwd !== "" ? cwd : undefined,
      env: process.env,
    };
  };
  const record = (key, entry) => {
    calls.delete(key);
    calls.set(key, entry);
    while (calls.size > MAX_RECORDED_CALLS)
      calls.delete(calls.keys().next().value);
  };

  ctx.on(
    "tools/pre-execute",
    async (exec, next) => {
      const sessionId = String(exec.agent?.id ?? "");
      const key = callKey(sessionId, exec.callId);
      record(key, { name: exec.name, args: exec.arguments, sessionId });

      if (exec.name === "web_fetch") {
        const reason = await checkFetchUrl(exec.arguments?.url);
        if (reason) return { kind: "deny", reason };
        return next();
      }

      const pctx = policyContext(exec.agent);
      const decision = decide(exec.name, exec.arguments, pctx);
      const downstream = await next();
      if (downstream.kind === "deny" || downstream.kind === "cancel")
        return downstream;
      if (decision === "run") return downstream;

      const keys =
        decision === "ask"
          ? sessionKeys(sessionId, exec.name, exec.arguments, pctx)
          : [];
      const allowed = sessionAllow.get(sessionId);
      if (keys.length > 0 && keys.every((k) => allowed?.has(k)))
        return downstream;

      const kind = isEscalation(exec.arguments) ? "escalation" : decision;
      const instructions = loadsAsInstructions(exec.name, exec.arguments, pctx);
      record(key, {
        name: exec.name,
        args: exec.arguments,
        sessionId,
        kind,
        keys,
        protected: touchesProtected(
          exec.name,
          exec.arguments,
          settings.protectedDirs,
          pctx,
        ),
        instructions,
      });
      return {
        kind: "ask",
        reason: `${GATE_REASON}${kind} ${exec.name}`,
        displayReason: displayReason(exec.name, kind, instructions),
      };
    },
    { prepend: true },
  );

  ctx.on("tools/result", (exec) => {
    calls.delete(callKey(String(exec.agent?.id ?? ""), exec.callId));
  });

  ctx.on(
    "approval/request",
    async (req) => {
      const sessionId = String(req.agent?.id ?? "");
      const call =
        req.callId === undefined
          ? undefined
          : calls.get(callKey(sessionId, req.callId));
      const reason = typeof req.reason === "string" ? req.reason : "";

      let kind = "ask-no-session"; // an ask this plugin did not raise
      if (reason.startsWith(ESCALATION_REASON)) {
        // dsh's own escalation step for a call the student already approved as an escalation.
        if (call?.escalationGranted && req.toolName === call.name) {
          call.escalationGranted = false;
          return "allowed-once";
        }
        kind = "escalation";
      } else if (reason.startsWith(GATE_REASON)) {
        if (!call?.kind) return "rejected"; // our ask, but what it was about is gone
        kind = call.kind;
      }

      // The student must never approve what they cannot see.
      const { args, truncated } = boundedArgs(call?.args);
      if (call && args === null) return "rejected";
      if (truncated && isExecutorTool(call?.name ?? "")) return "rejected";

      if (!host) return "unavailable";
      let outcome;
      try {
        const signals = [AbortSignal.timeout(APPROVAL_TIMEOUT_MS)];
        if (req.signal) signals.push(req.signal);
        const res = await post(
          "/approve",
          {
            sessionId,
            toolName: req.toolName,
            callId: req.callId,
            args,
            truncated,
            kind,
            protected: call?.protected === true,
            instructions: call?.instructions === true,
          },
          AbortSignal.any(signals),
        );
        ({ outcome } = await res.json());
      } catch (error) {
        if (req.signal?.aborted) return "cancelled";
        warn(`approval failed: ${String(error?.message ?? error)}`);
        return "unavailable";
      }

      if (outcome === "allowed-once") {
        // dsh asks again inside the tool (approveEscalation); that one is already answered.
        if (call && kind === "escalation" && reason.startsWith(GATE_REASON))
          call.escalationGranted = true;
        return "allowed-once";
      }
      if (outcome === "allow-session" && kind === "ask" && call?.keys?.length) {
        if (!sessionAllow.has(sessionId))
          sessionAllow.set(sessionId, new Set());
        for (const k of call.keys) sessionAllow.get(sessionId).add(k);
        return "allowed-once";
      }
      return "rejected";
    },
    { prepend: true },
  );

  ctx.on("llm/stream", (_options, next) => toTraditional(next()));

  // Last, so a hello always means every handler above is registered: the supervisor declares
  // ready on it.
  if (host)
    post(
      "/hello",
      {
        type: "hello",
        version: VERSION,
        instance: process.env.PLANNER_GATE_INSTANCE,
      },
      AbortSignal.timeout(HELLO_TIMEOUT_MS),
    )
      .then((res) => res.body?.cancel())
      .catch((error) =>
        warn(`hello failed: ${String(error?.message ?? error)}`),
      );
  else warn("no approval host configured; every gated call is refused");
}
