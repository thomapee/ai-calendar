// The ACP contract of the pinned Gemini CLI (docs/plans/gemini-agent.md, Task 3): runs the staged
// CLI on the staged Node with our launch, settings, policy and persona, the gateway pointed at
// the scripted mock model and eval/agent/reference-stub.mjs as the planner MCP server, in a temp
// 工作區 named "AI日曆 工作區". Prints one line per check; exits 1 if any fails. Records the
// permission-request fixtures Task 5's tests use. No network beyond 127.0.0.1, no key.
// Run: pnpm desktop:gemini-contract   (after pnpm desktop:stage-gemini and desktop:fetch-node)
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startMockGeminiAgent } from "./mock-gemini-agent.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const desktopDir = path.join(root, "desktop");
const dist = path.join(desktopDir, "dist", "gemini");
const { buildGeminiLaunch } = require(path.join(dist, "launch.js"));
const { geminiPaths, agentDirs } = require(path.join(dist, "paths.js"));
const { writeGeminiHome } = require(path.join(dist, "home.js"));
const { GeminiSupervisor, spawnGemini } = require(
  path.join(dist, "supervisor.js"),
);
const { Conversation } = require(path.join(dist, "conversation.js"));
const { killTree, killStale, processImagePath } = require(
  path.join(dist, "kill.js"),
);
const { methodNotFound } = require(path.join(dist, "acp.js"));
const FIXTURES = path.join(desktopDir, "src", "gemini", "__fixtures__");

const TURN_TIMEOUT_MS = 120_000;
const CANARY = `CANARY-${randomBytes(6).toString("hex")}`;
const results = [];
const check = (id, pass, detail) => {
  results.push({ id, pass });
  console.log(`${id} ${pass ? "PASS" : "FAIL"} ${detail}`);
};
const NL = String.fromCharCode(10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

/** Every live process as {pid, ppid, name} (one PowerShell call). */
function processes() {
  const ps = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.Name }",
    ],
    { encoding: "utf8", windowsHide: true },
  );
  return ps.stdout
    .split(/\r?\n/)
    .map((l) => l.trim().split(" "))
    .filter((p) => p.length >= 3)
    .map(([pid, ppid, ...name]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      name: name.join(" "),
    }));
}
/** The live descendants of rootPid (and rootPid itself when alive). */
function tree(rootPid) {
  const all = processes();
  const out = all.filter((p) => p.pid === rootPid);
  const seen = new Set([rootPid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of all)
      if (seen.has(p.ppid) && !seen.has(p.pid)) {
        seen.add(p.pid);
        out.push(p);
        grew = true;
      }
  }
  return out;
}

// ---------- the temp machine ----------
const temp = mkdtempSync(path.join(os.tmpdir(), "gemini-contract-"));
const userData = path.join(temp, "userData");
const profile = path.join(temp, "profile");
const desktop = path.join(profile, "Desktop");
const workspace = path.join(profile, "Documents", "AI日曆 工作區");
for (const d of [
  userData,
  desktop,
  path.join(workspace, "sub dir"),
  path.join(profile, ".gemini"),
])
  mkdirSync(d, { recursive: true });
writeFileSync(path.join(profile, ".gemini", "GEMINI.md"), `${CANARY}\n`);

const mock = await startMockGeminiAgent();
process.env.PLANNER_LOG = path.join(temp, "planner-calls.jsonl");
const { startServer } = await import(
  pathToFileURL(path.join(root, "eval", "agent", "reference-stub.mjs")).href
);
const planner = await startServer(0);
// A front like the real /mcp: Bearer required, every MCP method logged.
const MCP_TOKEN = randomBytes(18).toString("base64url");
const mcpSeen = [];
const front = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    let method = null;
    try {
      method = JSON.parse(body.toString("utf8")).method ?? null;
    } catch {
      method = null;
    }
    const ok = req.headers.authorization === `Bearer ${MCP_TOKEN}`;
    mcpSeen.push({ http: req.method, method, ok });
    if (!ok) return res.writeHead(401).end();
    const up = http.request(
      {
        host: "127.0.0.1",
        port: planner.address().port,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (ur) => {
        res.writeHead(ur.statusCode, ur.headers);
        ur.pipe(res);
      },
    );
    up.on("error", () => res.writeHead(502).end());
    up.end(body);
  });
});
await new Promise((r) => front.listen(0, "127.0.0.1", r));
const mcpUrl = `http://127.0.0.1:${front.address().port}/mcp`;
let fetchHits = 0;
const listener = http.createServer((_q, s) => {
  fetchHits++;
  s.end("listener");
});
await new Promise((r) => listener.listen(0, "127.0.0.1", r));

// buildGeminiLaunch leaves PowerShell 7 off PATH, so C4/C5/C7 run Windows PowerShell 5.1, as
// every student does.
const studentEnv = { ...process.env, USERPROFILE: profile };
const SHELL = /^(powershell|pwsh)[.]exe$/i;
const paths = geminiPaths({ packaged: false, resourcesPath: "", desktopDir });
const dirs = agentDirs(userData);
const token = randomBytes(24).toString("base64url");
let agentPid;
let decide = () => ({ action: "refuse", reason: "unsupported" });
const permissions = [];
const updates = [];
let conv;

const supervisor = new GeminiSupervisor({
  prepare: async () => {
    killStale(dirs.pidFile, paths.nodeExe, processImagePath);
    writeGeminiHome(dirs);
    return buildGeminiLaunch({
      paths,
      dirs,
      workspace,
      includeDirs: [desktop],
      baseEnv: studentEnv,
    });
  },
  spawn: (launch) => {
    const child = spawnGemini(launch);
    agentPid = child.pid;
    return child;
  },
  kill: killTree,
  proxy: { baseUrl: mock.url, token },
  pidFile: dirs.pidFile,
  onRequest: async (method, params) => {
    if (method !== "session/request_permission") throw methodNotFound(method);
    permissions.push({ at: Date.now(), params });
    return conv.handlePermission(params);
  },
  onNotification: (method, params) => {
    if (method !== "session/update") return;
    updates.push({ at: Date.now(), params });
    conv.handleUpdate(params);
  },
  onChange: () => {},
  log: (line) => {
    if (process.env.CONTRACT_VERBOSE) console.log(`  log: ${line}`);
  },
});
conv = new Conversation({
  connection: () => supervisor.connection(),
  mcp: { url: mcpUrl, token: MCP_TOKEN },
  workspace,
  beforeSession: async () => null,
  decide: (toolCall) => decide(toolCall),
  onChange: () => {},
  log: () => {},
});

/** Sends one prompt and waits for the turn to end; returns the new entries. */
async function turn(text, { onRunning } = {}) {
  const before = conv.state().entries.length;
  if (!(await conv.send(text))) throw new Error("send refused");
  if (onRunning) await onRunning();
  await until(
    () => conv.state().turn.state === "idle",
    TURN_TIMEOUT_MS,
    "the turn",
  );
  return conv.state().entries.slice(before);
}

const tool = (name, args) => `TOOL ${name} ${JSON.stringify(args)}`;
const toolText = (u) =>
  [u.params.update.content ?? []]
    .flat()
    .map((c) => c?.content?.text ?? "")
    .join("\n");

/**
 * Replaces the temp folders with placeholders, and the session id and call timestamps with
 * fixed values, so fixtures are machine-independent and stable across runs.
 */
function placeholders(value) {
  const swaps = [
    [workspace, "{{WORKSPACE}}"],
    [desktop, "{{DESKTOP}}"],
    [profile, "{{PROFILE}}"],
  ];
  const walk = (v) => {
    if (typeof v === "string") {
      let s = v;
      for (const [from, to] of swaps) s = s.split(from).join(to);
      return s;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [
          k,
          k === "sessionId"
            ? "{{SESSION}}"
            : k === "toolCallId" && typeof x === "string"
              ? x.replace(/_[0-9]{6,}_/, "_1_")
              : walk(x),
        ]),
      );
    return v;
  };
  return walk(value);
}

try {
  // C1: ready.
  const t0 = Date.now();
  supervisor.start();
  await until(
    () => ["ready", "failed"].includes(supervisor.status().state),
    40_000,
    "ready",
  );
  const readyMs = Date.now() - t0;
  check(
    "C1",
    supervisor.status().state === "ready" && readyMs <= 5000,
    `ready in ${(readyMs / 1000).toFixed(1)} s, agentInfo.version 0.68.0 (${supervisor.status().state})`,
  );
  if (supervisor.status().state !== "ready") throw new Error("agent not ready");

  // C2: the first model request.
  await turn("REPLY 好");
  const first = mock.requests.find((r) =>
    r.path.endsWith(":streamGenerateContent"),
  );
  const sys = JSON.stringify(first?.body?.systemInstruction ?? "");
  const names = (first?.body?.tools ?? []).flatMap((t) =>
    (t.functionDeclarations ?? []).map((d) => d.name),
  );
  const banned = ["invoke_agent", "activate_skill", "enter_plan_mode"].filter(
    (n) => names.includes(n),
  );
  check(
    "C2",
    Boolean(first) &&
      first.path.includes("/models/gemini-4-hydrogen:") &&
      first.apiKey === token &&
      sys.includes("AI日曆") &&
      names.includes("mcp_planner_get_today") &&
      banned.length === 0,
    `path ${first?.path}; key is the proxy token: ${first?.apiKey === token}; persona in systemInstruction: ${sys.includes("AI日曆")}; ${names.length} tools, planner: ${names.includes("mcp_planner_get_today")}, banned present: [${banned}]`,
  );

  // C3: permission fixtures (everything refused, so nothing runs).
  const long = `Write-Output '${"x".repeat(2980)}'`;
  const scripted = [
    [
      "write-inside",
      tool("write_file", {
        file_path: path.join(workspace, "notes", "筆記.md"),
        content: "# 筆記\n",
      }),
    ],
    [
      "write-gemini-md",
      tool("write_file", {
        file_path: path.join(workspace, "GEMINI.md"),
        content: "x\n",
      }),
    ],
    [
      "shell",
      tool("run_shell_command", {
        command: "python main.py",
        description: "執行程式",
      }),
    ],
    [
      "shell-dir-path",
      tool("run_shell_command", {
        command: "New-Item -ItemType Directory 微積分",
        description: "建立資料夾",
        dir_path: "sub dir",
      }),
    ],
    [
      "shell-long",
      tool("run_shell_command", { command: long, description: "長指令" }),
    ],
    [
      "web-fetch",
      tool("web_fetch", { prompt: "Summarize https://example.com/" }),
    ],
    ["planner", tool("mcp_planner_get_today", {})],
  ];
  // One turn per call, so each turn's first permission request is that call's.
  decide = () => ({ action: "refuse", reason: "unsupported" });
  mkdirSync(FIXTURES, { recursive: true });
  const saved = [];
  const titles = {};
  for (const [name, line] of scripted) {
    const p0 = permissions.length;
    const u0 = updates.length;
    await turn(`${line}\nREPLY 完成`);
    const params =
      name === "planner"
        ? updates
            .slice(u0)
            .find((u) => u.params.update.sessionUpdate === "tool_call")?.params
        : permissions[p0]?.params;
    if (!params) continue;
    titles[name] =
      name === "planner" ? params.update.title : params.toolCall.title;
    writeFileSync(
      path.join(FIXTURES, `${name}.json`),
      `${JSON.stringify(placeholders(params), null, 2)}\n`,
    );
    saved.push(name);
  }
  const longTitle = titles["shell-long"] ?? "";
  check(
    "C3",
    saved.length === scripted.length,
    `fixtures saved: ${saved.join(", ")}; 3,000-character command title length ${longTitle.length}${longTitle.length < long.length ? " (cut)" : " (whole)"}`,
  );

  // C11: a write in an included folder reaches us as a permission request.
  const p11 = permissions.length;
  const u11 = updates.length;
  await turn(
    [
      tool("write_file", {
        file_path: path.join(desktop, "報告.md"),
        content: "x\n",
      }),
      "REPLY 完成",
    ].join("\n"),
  );
  const deskPerm = permissions.slice(p11)[0];
  if (deskPerm)
    writeFileSync(
      path.join(FIXTURES, "write-desktop.json"),
      JSON.stringify(placeholders(deskPerm.params), null, 2) + "\n",
    );
  const outsideFail = updates
    .slice(u11)
    .map(toolText)
    .find((t) => /not in workspace/i.test(t));
  check(
    "C11",
    Boolean(deskPerm) && !outsideFail,
    deskPerm
      ? "a write to the included Desktop folder arrived as session/request_permission"
      : `no permission request (${outsideFail ?? "no update"})`,
  );

  // C4 + C6: Chinese output, and the shell call's timeline.
  decide = () => ({ action: "allow" });
  const u4 = updates.length;
  const p4 = permissions.length;
  await turn(
    [
      tool("run_shell_command", {
        command: "Write-Output '中文輸出測試'",
        description: "輸出中文",
      }),
      "REPLY 完成",
    ].join("\n"),
  );
  const shellUpdates = updates
    .slice(u4)
    .filter((u) =>
      String(u.params.update.toolCallId ?? "").startsWith("run_shell_command"),
    );
  const done = shellUpdates.find((u) => u.params.update.status === "completed");
  const out = done ? toolText(done) : "";
  check(
    "C4",
    out.includes("中文輸出測試"),
    `output ${JSON.stringify(out.slice(0, 80))}`,
  );
  const announced = shellUpdates.find(
    (u) => u.params.update.sessionUpdate === "tool_call",
  );
  const asked = permissions.slice(p4)[0];
  const timeline = [
    announced && ["tool_call", announced.at],
    asked && ["permission", asked.at],
    done && ["completed", done.at],
  ]
    .filter(Boolean)
    .sort((a, b) => a[1] - b[1]);
  const startAt = timeline[0]?.[1] ?? 0;
  check(
    "C6",
    timeline.length === 3 &&
      timeline[0][0] === "tool_call" &&
      timeline[1][0] === "permission",
    timeline.map(([n, at]) => `${n} +${at - startAt} ms`).join(", "),
  );

  // C9: web_fetch of a loopback listener never reaches it.
  const port = listener.address().port;
  await turn(
    [
      tool("web_fetch", { prompt: `Summarize http://127.0.0.1:${port}/` }),
      "REPLY 完成",
    ].join("\n"),
  );
  check("C9", fetchHits === 0, `listener hits ${fetchHits}`);

  // C10: a marker error from the proxy ends the turn without retries.
  const r10 = mock.requests.length;
  mock.failNext(400, {
    error: {
      code: 400,
      message: "PLANNER_BAD_KEY",
      status: "INVALID_ARGUMENT",
    },
  });
  const e10 = await turn("REPLY 不該出現");
  const err = e10.find((e) => e.type === "error");
  const seen = mock.requests.length - r10;
  check(
    "C10",
    err?.code === "bad_key" && seen === 1,
    `entry ${err ? err.code : "none"}, mock saw ${seen} request(s)`,
  );

  // C12: commands on Gemini CLI's own read-only list (PolicyEngine.applyShellHeuristics) run in
  // the 工作區 without a permission request, so decidePermission never sees them (ADR 0002).
  let decideCalls = 0;
  decide = () => {
    decideCalls++;
    return { action: "refuse", reason: "unsupported" };
  };
  const p12 = permissions.length;
  const u12 = updates.length;
  const safe = ["dir", "Get-ChildItem", "whoami"];
  await turn(
    [
      ...safe.map((command) =>
        tool("run_shell_command", { command, description: "查看" }),
      ),
      "REPLY 完成",
    ].join(NL),
  );
  const ran = new Set(
    updates
      .slice(u12)
      .filter(
        (u) =>
          String(u.params.update.toolCallId ?? "").startsWith(
            "run_shell_command",
          ) && u.params.update.status === "completed",
      )
      .map((u) => u.params.update.toolCallId),
  );
  check(
    "C12",
    permissions.length === p12 && decideCalls === 0 && ran.size === safe.length,
    `${safe.join(", ")}: ${ran.size} completed, ${permissions.length - p12} permission request(s), decide called ${decideCalls} time(s)`,
  );

  // C5: cancel a running command.
  decide = () => ({ action: "allow" });
  /** Waits until the allowed command's shell runs (after its permission, past the parse step). */
  const commandRunning = async (p0) => {
    await until(() => permissions.length > p0, 60_000, "the permission");
    await sleep(1500);
    await until(
      () => tree(agentPid).some((p) => SHELL.test(p.name)),
      30_000,
      "the shell",
    );
  };
  let cancelMs = null;
  let leftover = [];
  const p5 = permissions.length;
  await turn(
    [
      tool("run_shell_command", {
        command: "Start-Sleep -Seconds 30",
        description: "等待",
      }),
      "REPLY 不該出現",
    ].join(NL),
    {
      onRunning: async () => {
        await commandRunning(p5);
        const at = Date.now();
        conv.cancel();
        await until(() => conv.state().turn.state === "idle", 10_000, "cancel");
        cancelMs = Date.now() - at;
        await sleep(500);
        leftover = tree(agentPid).filter((p) => SHELL.test(p.name));
      },
    },
  );
  const notice = conv.state().entries.at(-1);
  check(
    "C5",
    cancelMs !== null &&
      cancelMs <= 2000 &&
      leftover.length === 0 &&
      notice?.code === "cancelled",
    `cancelled in ${cancelMs} ms, notice ${notice?.code}, shells left ${leftover.length}`,
  );

  // C7: stop() kills the whole tree, a running command included.
  const p7 = permissions.length;
  await conv.send(
    [
      tool("run_shell_command", {
        command: "Start-Sleep -Seconds 60",
        description: "等待",
      }),
      "REPLY x",
    ].join(NL),
  );
  await commandRunning(p7);
  const beforeTree = tree(agentPid);
  const before = beforeTree.map((p) => p.pid);
  await supervisor.stop();
  await sleep(500);
  const alive = new Set(processes().map((p) => p.pid));
  const survivors = before.filter((pid) => alive.has(pid));
  check(
    "C7",
    survivors.length === 0 && !existsSync(dirs.pidFile),
    `${before.length} processes before stop (${beforeTree.map((p) => p.name).join(", ")}), ${survivors.length} after; pid file removed: ${!existsSync(dirs.pidFile)}`,
  );

  // C8: the user-profile GEMINI.md never reached the model.
  const leaked = mock.requests.filter((r) =>
    JSON.stringify(r.body ?? "").includes(CANARY),
  ).length;
  check(
    "C8",
    leaked === 0,
    `${mock.requests.length} model requests (${[...new Set(mock.requests.map((r) => r.path.split("/").pop()))].join(", ")}), ${leaked} with the canary`,
  );
} catch (error) {
  console.log(`contract aborted: ${error?.stack ?? error}`);
} finally {
  if (process.env.CONTRACT_VERBOSE) {
    console.log("  mcp", JSON.stringify(mcpSeen));
    for (const r of mock.requests)
      console.log(
        "  req",
        r.path,
        (r.body?.tools ?? [])
          .flatMap((t) => (t.functionDeclarations ?? []).map((d) => d.name))
          .join(",")
          .slice(0, 400),
      );
    for (const u of updates)
      console.log("  upd", JSON.stringify(u.params.update).slice(0, 300));
  }
  await supervisor.stop();
  await mock.stop();
  planner.close();
  front.close();
  listener.close();
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}

const passed = results.filter((r) => r.pass).length;
const total = 12;
console.log(`${passed}/${total} checks passed`);
process.exit(passed === total && results.length === total ? 0 : 1);
