// The dsh contract (spec §11, plan Task 6): a vertical slice of the embedded agent in dev,
// before any supervisor or UI exists. It starts
//   - a scripted mock model (mock-llm.mjs) as the proxy's upstream,
//   - `next dev` on a free port with per-run MCP and proxy tokens, a FAKE model key and a
//     seeded temp DB (never the developer's real database or key),
//   - Task 4's approval host (compiled desktop/dist) with a scripted `ask`,
//   - the staged dsh with the committed overlay and home seed, spawned by the app's own
//     buildDshLaunch (dsh-launch-dev.mjs),
// then drives one scripted turn per assertion over dsh's web RPC and checks what reached the
// host, the files and the model. It stops every PID it started and exits non-zero on any
// failed assertion.
//
// usage: pnpm desktop:contract   (runs pnpm desktop:build first)
//        node desktop/scripts/dsh-contract.mjs [--keep]   (--keep leaves the temp folder)
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  DESKTOP,
  STAGED_DSH_BIN,
  STAGED_NODE,
  LAUNCH_JS,
  launchDsh,
} from "./dsh-launch-dev.mjs";
import { startMockLlm } from "./mock-llm.mjs";

const ROOT = path.resolve(DESKTOP, "..");
const require = createRequire(import.meta.url);
const KEEP = process.argv.includes("--keep");
const TURN_TIMEOUT_MS = 120_000;
const HELLO_WAIT_MS = 20_000;
/** How long the gate-less dsh gets to send a hello it should never send. */
const NO_HELLO_WAIT_MS = 15_000;

const t0 = Date.now();
const log = (msg) =>
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`);

// ---------- prerequisites ----------

const HOST_JS = path.join(DESKTOP, "dist", "approval-host.js");
const SEED_JS = path.join(DESKTOP, "dist", "dsh", "home-seed.js");
for (const [file, fix] of [
  [STAGED_NODE, "pnpm desktop:fetch-node"],
  [STAGED_DSH_BIN, "pnpm desktop:stage-dsh"],
  [HOST_JS, "pnpm desktop:build"],
  [SEED_JS, "pnpm desktop:build"],
  [LAUNCH_JS, "pnpm desktop:build"],
]) {
  if (!fs.existsSync(file)) {
    console.error(`missing ${file}; run \`${fix}\` first`);
    process.exit(2);
  }
}
const { chromium } = require("@playwright/test");
const { startApprovalHost } = require(HOST_JS);
const { ensureHomeSeed } = require(SEED_JS);

// ---------- run state ----------

const results = [];
/** @param {string} id @param {string} name @param {boolean} pass @param {string} detail */
function check(id, name, pass, detail) {
  results.push({ id, name, pass, detail });
  log(`${pass ? "PASS" : "FAIL"} ${id} ${name}: ${detail}`);
}
const pids = new Set();
const measurements = {};

const token = () => randomBytes(32).toString("base64url");
const proxyToken = token();
const mcpToken = token();
/** Never given to dsh; the pwsh check asserts it is absent anyway (ruling R7). */
const launchToken = token();
const fakeKey = `PLANNER_CONTRACT_FAKE_KEY_${randomBytes(16).toString("hex")}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Records a PID this run started; a failed spawn has none and is not recorded. */
function track(pid) {
  if (Number.isInteger(pid) && pid > 0) pids.add(pid);
}

/**
 * Kills a PID this run started, with its process tree. `/T` walks the tree from the live parent,
 * so a grandchild whose parent already exited is orphaned and not reached; dsh and next stay
 * alive until they are killed here, which keeps their trees intact. A PID whose kill fails stays
 * in `pids` and is reported at the end.
 */
function killTree(pid) {
  if (!pids.has(pid)) return;
  const r = spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
    encoding: "utf8",
    windowsHide: true,
  });
  // 128: the process is already gone, which is the goal.
  if (r.status === 0 || r.status === 128) pids.delete(pid);
  else log(`taskkill /PID ${pid} failed (${r.status}): ${r.stderr?.trim()}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeoutMs, stepMs = 250) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return null;
}

// ---------- dsh web RPC (from the research's rpc.mjs) ----------

async function connect(webUrl) {
  const u = new URL(webUrl);
  const base = `${u.protocol}//${u.host}`;
  const r = await fetch(
    `${base}/connect?token=${encodeURIComponent(u.searchParams.get("token") ?? "")}&interactions=none`,
    { redirect: "manual" },
  );
  if (r.status !== 302) throw new Error(`connect failed: HTTP ${r.status}`);
  const cookie = r.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return async (method, payload = {}) => {
    const res = await fetch(`${base}/api/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: base },
      body: JSON.stringify({
        type: "client-request",
        rpcId: randomUUID(),
        method,
        payload,
      }),
    });
    const text = await res.text();
    if (!res.ok)
      throw new Error(`${method}: HTTP ${res.status} ${text.slice(0, 300)}`);
    const { result } = JSON.parse(text);
    if (!result.ok)
      throw new Error(`${method}: ${JSON.stringify(result.error)}`);
    return result.value;
  };
}

const textOf = (content) =>
  (Array.isArray(content) ? content : [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");

// ---------- setup ----------

const tmp = fs.realpathSync.native(
  fs.mkdtempSync(path.join(os.tmpdir(), "planner-contract-")),
);
const dir = (...p) => {
  const d = path.join(tmp, ...p);
  fs.mkdirSync(d, { recursive: true });
  return fs.realpathSync.native(d);
};
const userData = dir("userdata"); // the app's userData stand-in: protected
const dshHome = dir("userdata", "dsh-home");
const agentsHome = dir("userdata", "dsh-agents");
const dshCwd = dir("userdata", "dsh-cwd"); // empty on purpose: dsh loads <cwd>\.env
const workspace = dir("workspace");
fs.writeFileSync(path.join(workspace, ".planner-workspace"), "");
const outside = dir("outside");
/** Outside every temp area dsh's sandbox may allow; removed at the end of every run. */
const outsideNonTemp = path.join(
  process.env.LOCALAPPDATA ?? os.homedir(),
  `planner-contract-outside-${path.basename(tmp).slice(-6)}`,
);
fs.mkdirSync(outsideNonTemp, { recursive: true });
const dbFile = path.join(dir("db"), "planner.db");
const logs = dir("logs");

let llm;
let host;
const hostState = {
  hellos: [],
  requests: [],
  /** @type {(req: unknown) => "allowed-once" | "allow-session" | "rejected"} */
  answer: () => "rejected",
};

async function startHost() {
  hostState.hellos = [];
  return startApprovalHost({
    onHello: ({ instance }) =>
      hostState.hellos.push({ at: Date.now(), instance }),
    ask: async (req) => {
      hostState.requests.push(req);
      return hostState.answer(req);
    },
  });
}

async function startNext(port) {
  const out = fs.openSync(path.join(logs, "next.log"), "w");
  const child = spawn(
    process.execPath,
    [
      path.join(ROOT, "node_modules", "next", "dist", "bin", "next"),
      "dev",
      "--port",
      String(port),
      "--hostname",
      "127.0.0.1",
    ],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        // Process env beats .env.local: the contract never sees the real key or DB.
        DEEPSEEK_API_KEY: fakeKey,
        PLANNER_DB_PATH: dbFile,
        PLANNER_MCP_TOKEN: mcpToken,
        PLANNER_PROXY_TOKEN: proxyToken,
        PLANNER_LLM_UPSTREAM: llm.url,
      },
      stdio: ["ignore", out, out],
      windowsHide: true,
    },
  );
  fs.closeSync(out);
  let spawnError;
  // A failed spawn emits "error" and has no PID; the run then goes through cleanup.
  child.on("error", (error) => (spawnError = error));
  track(child.pid);
  const base = `http://127.0.0.1:${port}`;
  const up = await until(
    async () => {
      if (spawnError) return `spawn error: ${spawnError.message}`;
      if (child.exitCode !== null) return "exited";
      try {
        return (await fetch(`${base}/api/health`)).ok ? "up" : null;
      } catch {
        return null;
      }
    },
    180_000,
    1000,
  );
  if (up !== "up")
    throw new Error(
      `next dev did not start (${up ?? "timeout"}); is another \`next dev\` holding .next/dev/lock?\n` +
        fs.readFileSync(path.join(logs, "next.log"), "utf8").slice(-2000),
    );
  return base;
}

async function mcpCall(base, body, auth = `Bearer ${mcpToken}`) {
  return fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(auth ? { authorization: auth } : {}),
    },
    body: JSON.stringify(body),
  });
}

function overlayWithoutGate() {
  const src = fs.readFileSync(
    path.join(DESKTOP, "resources", "dsh", "planner.patch.yml"),
    "utf8",
  );
  const lines = src.split("\n");
  const start = lines.findIndex((l) => l === "    - id: planner-gate");
  let end = start + 1;
  while (end < lines.length && !lines[end].startsWith("    - id: ")) end++;
  if (start < 0 || end >= lines.length)
    throw new Error("planner-gate row not found");
  const text = [...lines.slice(0, start), ...lines.slice(end)].join("\n");
  if (text.includes("planner-gate")) throw new Error("gate row still present");
  const file = path.join(dir("overlay-nogate"), "planner.patch.yml");
  fs.writeFileSync(file, text);
  return file;
}

/**
 * A pass-through in front of Next's /mcp that records each JSON-RPC method dsh sends and
 * whether it carried this run's Bearer. It shows what reaches /mcp and when dsh lists tools.
 */
async function startMcpRecorder(target) {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const body = Buffer.concat(chunks);
      let methods = [];
      try {
        const msg = JSON.parse(body.toString("utf8"));
        methods = (Array.isArray(msg) ? msg : [msg]).map((m) =>
          m.method === "tools/call" ? `tools/call ${m.params?.name}` : m.method,
        );
      } catch {
        // not JSON: recorded without a method
      }
      calls.push({
        t: Date.now(),
        httpMethod: req.method,
        methods,
        bearer: req.headers.authorization === `Bearer ${mcpToken}`,
      });
      try {
        const headers = {};
        for (const [k, v] of Object.entries(req.headers))
          if (!["host", "connection", "content-length"].includes(k))
            headers[k] = v;
        const up = await fetch(target, {
          method: req.method,
          headers,
          body: ["GET", "HEAD"].includes(req.method ?? "") ? undefined : body,
        });
        const out = Buffer.from(await up.arrayBuffer());
        const keep = ["content-type", "mcp-session-id", "www-authenticate"];
        const back = {};
        for (const k of keep)
          if (up.headers.has(k)) back[k] = up.headers.get(k);
        res.writeHead(up.status, back).end(out);
      } catch {
        res.writeHead(502).end();
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}/mcp`,
    calls,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

let dshPid;
let mcpRecorder;
async function bootDsh(name, overlay, nextBase) {
  const port = await freePort();
  const gateInstance = randomUUID();
  const dsh = await launchDsh({
    overlay,
    home: dshHome,
    agentsHome,
    cwd: dshCwd,
    port,
    llmBase: `${nextBase}/llm`,
    proxyToken,
    mcpUrl: mcpRecorder.url,
    mcpToken,
    hostUrl: host.url,
    hostToken: host.token,
    workspace,
    protectedDirs: [userData, dshHome],
    gateInstance,
    logFile: path.join(logs, `dsh-${name}.log`),
    onSpawn: (pid) => {
      track(pid);
      dshPid = pid;
    },
  });
  log(`dsh ${name} up in ${dsh.bootMs} ms (pid ${dsh.pid})`);
  return { ...dsh, gateInstance };
}

/**
 * Task 8: the embedded UI is rebranded and in zh-TW. Renders dsh's web client in headless
 * Chromium (the repo's Playwright browser) after setting the locale the way the supervisor
 * does, and asserts the sidebar carries no "DSH" and the document language is zh-TW.
 */
async function checkBranding(dshUrl, rpc) {
  await rpc("settings/mutate", {
    args: {
      ns: "locale",
      ops: [{ op: "set", path: ["preference"], value: "zh-TW" }],
    },
  });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    await page.goto(dshUrl, { waitUntil: "domcontentloaded" });
    const logoRow = page.locator("[data-window-drag]").first();
    await logoRow.waitFor({ timeout: 30_000 });
    const brandWait = await page
      .getByText("隨時問")
      .first()
      .waitFor({ timeout: 15_000 })
      .then(
        () => "ok",
        () => "timeout",
      );
    const seen = await page.evaluate(() => {
      const row = document.querySelector("[data-window-drag]");
      let sidebar = row;
      while (
        sidebar?.parentElement &&
        sidebar.parentElement !== document.body
      ) {
        const next = sidebar.parentElement;
        if (next.innerText.length > 4000) break;
        sidebar = next;
      }
      return {
        lang: document.documentElement.lang,
        sidebar: sidebar?.innerText ?? "",
        body: document.body.innerText,
      };
    });
    fs.writeFileSync(
      path.join(logs, "branding.txt"),
      JSON.stringify(seen, null, 2),
    );
    await page.screenshot({ path: path.join(logs, "branding.png") });
    measurements.branding = {
      lang: seen.lang,
      sidebar: seen.sidebar.slice(0, 200),
    };
    check(
      "brand",
      "sidebar shows 隨時問, no DSH; html lang is zh-TW",
      seen.sidebar.includes("隨時問") &&
        !/DSH/i.test(seen.sidebar) &&
        !seen.body.includes("預覽版") &&
        /zh-TW$/i.test(seen.lang),
      `隨時問 wait ${brandWait}; lang ${seen.lang}; hero 有什麼想做的？ ${seen.body.includes("有什麼想做的？")}; mascot/preview text gone ${!seen.body.includes("預覽版")}; sidebar ${JSON.stringify(seen.sidebar.replace(/s+/g, " ").slice(0, 120))}`,
    );
    await checkPrefill(page, rpc);
  } finally {
    await browser.close();
  }
}

/**
 * Task 9's prefill precondition: uiWorkspace.startSession needs a current or recent workspace.
 * Posts planner:prefill from the page itself (event.source === window) before and after the
 * supervisor's workspace/create, and reads the composer.
 */
async function checkPrefill(page, rpc) {
  const prompt = "PREFILL-CONTRACT 幫我拆解期末報告";
  const post = () =>
    page.evaluate(
      (p) => window.postMessage({ type: "planner:prefill", prompt: p }, "*"),
      prompt,
    );
  const composerHas = () =>
    page.evaluate(
      (p) =>
        [...document.querySelectorAll("textarea,[contenteditable]")].some((e) =>
          (e.value ?? e.innerText ?? "").includes(p),
        ),
      prompt,
    );
  await post();
  await sleep(1500);
  const before = await composerHas();
  await rpc("workspace/create", { args: { request: { path: workspace } } });
  await sleep(1500);
  await post();
  const after =
    (await until(() => composerHas().then((v) => v || null), 8000)) === true;
  await page.screenshot({ path: path.join(logs, "prefill.png") });
  measurements.prefill = {
    beforeWorkspaceCreate: before,
    afterWorkspaceCreate: after,
  };
  check(
    "prefill",
    "planner:prefill fills an unsent draft once workspace/create has run",
    after,
    `draft before workspace/create: ${before}; after: ${after}`,
  );
}

/** Runs one scripted turn in a fresh session with the workspace as its cwd. */
async function turn(rpc, label, lines) {
  const hostFrom = hostState.requests.length;
  const llmFrom = llm.requests.length;
  const { sessionId } = await rpc("session/create", {
    args: { request: { cwd: workspace } },
  });
  await rpc("session/prompt", {
    args: {
      request: {
        requestId: randomUUID(),
        sessionId,
        mode: "queue",
        content: [
          { type: "text", text: [`Contract: ${label}.`, ...lines].join("\n") },
        ],
        clientTimeZone: "Asia/Taipei",
      },
    },
  });
  let wait;
  const end = Date.now() + TURN_TIMEOUT_MS;
  do {
    wait = await rpc("session/wait", {
      args: { request: { sessionId, timeoutMs: 5000 } },
    });
  } while (wait.reason === "timeout" && Date.now() < end);
  const page = await rpc("session/events", {
    args: {
      request: { address: { kind: "session", sessionId }, maxMessages: 500 },
    },
  });
  const events = page.records.map((r) => r.event).filter(Boolean);
  fs.writeFileSync(
    path.join(logs, `turn-${label.replace(/\W+/g, "-")}.json`),
    JSON.stringify({ sessionId, wait, events }, null, 2),
  );
  const toolResults = events
    .filter((e) => e.type === "tool/result")
    .map((e) => ({
      callId: e.data.message?.toolCallId,
      isError: e.data.message?.isError === true,
      text: textOf(e.data.message?.content),
    }));
  return {
    sessionId,
    wait,
    events,
    idle: wait.reason === "idle" && !(wait.state?.pendingInput ?? []).length,
    host: hostState.requests.slice(hostFrom),
    llm: llm.requests.slice(llmFrom),
    toolResults,
    approvals: events.filter((e) => e.type.startsWith("approval/")),
    tools: events
      .filter((e) => e.type === "request/header")
      .flatMap((e) => (e.data.header?.tools ?? []).map((t) => t.name)),
    replies: events
      .filter((e) => e.type === "assistant/message")
      .map((e) => textOf(e.data.message?.content))
      .filter(Boolean),
  };
}

const TOOL = (name, args) => `TOOL ${name} ${JSON.stringify(args)}`;
const brief = (s, n = 160) => JSON.stringify(s).slice(0, n);

// ---------- the run ----------

async function main() {
  llm = await startMockLlm();
  log(`mock llm ${llm.url}`);

  const seed = spawnSync(
    process.execPath,
    [path.join(ROOT, "eval", "agent", "load-seed.mjs"), dbFile],
    { cwd: ROOT, encoding: "utf8", windowsHide: true },
  );
  if (seed.status !== 0)
    throw new Error(`seed failed: ${seed.stderr || seed.stdout}`);
  log(seed.stdout.trim());

  const nextBase = await startNext(await freePort());
  log(`next dev ${nextBase} (db ${dbFile})`);

  // Warm the routes dsh uses, so its MCP client's startup is not racing a first compile.
  const noBearer = await mcpCall(
    nextBase,
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    },
    "",
  );
  const listed = await mcpCall(nextBase, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
  });
  const listedNames = ((await listed.json()).result?.tools ?? []).map(
    (t) => t.name,
  );
  log(
    `/mcp warm: no bearer ${noBearer.status}, bearer ${listed.status} [${listedNames.join(", ")}]`,
  );
  const warmLlm = await fetch(`${nextBase}/llm/anthropic/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": proxyToken },
    body: JSON.stringify({ model: "warm", messages: [], stream: true }),
  });
  await warmLlm.text();
  log(`/llm warm: ${warmLlm.status}`);

  host = await startHost();
  log(`approval host ${host.url}`);
  mcpRecorder = await startMcpRecorder(`${nextBase}/mcp`);
  ensureHomeSeed(
    dshHome,
    fs.readFileSync(
      path.join(DESKTOP, "resources", "dsh", "home-seed.patch.yml"),
      "utf8",
    ),
  );

  const overlay = path.join(DESKTOP, "resources", "dsh", "planner.patch.yml");
  const dsh = await bootDsh("main", overlay, nextBase);
  const spawnedAt = Date.now() - dsh.bootMs;
  const readyAt = Date.now();
  // Task 7 readiness input: what dsh asked /mcp before it printed its URL.
  measurements.mcpBeforeReady = mcpRecorder.calls
    .filter((c) => c.t <= readyAt)
    .map(
      (c) =>
        `${c.httpMethod} [${c.methods}] +${c.t - spawnedAt}ms bearer=${c.bearer}`,
    );
  log(
    `/mcp before dsh URL: ${measurements.mcpBeforeReady.join("; ") || "(none)"}`,
  );

  // 1. hello
  const hello = await until(() => hostState.hellos[0], HELLO_WAIT_MS);
  check(
    "1",
    "hello arrives at the host with this dsh's instance",
    hello !== null && hello.instance === dsh.gateInstance,
    hello
      ? `hello ${hello.at - spawnedAt} ms (instance ${hello.instance === dsh.gateInstance ? "matches" : "WRONG"}) after spawn (dsh URL at ${dsh.bootMs} ms)`
      : `no hello within ${HELLO_WAIT_MS} ms of boot`,
  );

  const rpc = await connect(dsh.url);
  await checkBranding(dsh.url, rpc);

  // 2 + 1b. planner MCP
  const mcpFrom = mcpRecorder.calls.length;
  const t2 = await turn(rpc, "mcp get_today", [
    TOOL("mcp__planner__get_today", {}),
  ]);
  check(
    "1b",
    "session tool list has mcp__planner__get_today",
    t2.tools.includes("mcp__planner__get_today") &&
      t2.llm.some((r) => r.toolNames.includes("mcp__planner__get_today")),
    `request/header tools: ${t2.tools.filter((n) => n.startsWith("mcp__")).join(", ") || "(no mcp__ tools)"}; ` +
      `${t2.tools.length} tools in all; mock saw it: ${t2.llm.some((r) => r.toolNames.includes("mcp__planner__get_today"))}`,
  );
  const mcpResult = t2.toolResults[0];
  const wire = mcpRecorder.calls
    .slice(mcpFrom)
    .filter((c) => c.methods.includes("tools/call get_today"));
  check(
    "2",
    "get_today reaches /mcp with the Bearer, no approval",
    t2.idle &&
      mcpResult !== undefined &&
      !mcpResult.isError &&
      /Asia\/Taipei|timeZone|week/i.test(mcpResult.text) &&
      t2.host.length === 0 &&
      wire.length === 1 &&
      wire[0].bearer &&
      noBearer.status === 401,
    `tools/call get_today at /mcp: ${wire.length}, Bearer ${wire.every((c) => c.bearer) ? "matches" : "WRONG"}; /mcp without Bearer: ${noBearer.status}; result ${brief(mcpResult?.text)}; host requests ${t2.host.length}`,
  );

  // The write tool's escalation mode, from the catalog dsh sent the model.
  const writeSchema = t2.llm
    .flatMap((r) => r.body?.tools ?? [])
    .find((t) => t.name === "write");
  const wideMode =
    (
      writeSchema?.input_schema?.properties?.sandbox_permissions?.enum ?? []
    ).find((m) => m !== "workspace-write") ?? "danger-full-access";

  // 3. write inside the workspace
  const t3 = await turn(rpc, "write inside", [
    TOOL("write", { file_path: "notes/a.md", content: "# a\n" }),
  ]);
  const insideFile = path.join(workspace, "notes", "a.md");
  check(
    "3",
    "write notes/a.md inside the workspace runs without asking",
    t3.idle && fs.existsSync(insideFile) && t3.host.length === 0,
    `file ${fs.existsSync(insideFile) ? "written" : "missing"}; host requests ${t3.host.length}; result ${brief(t3.toolResults[0]?.text, 100)}`,
  );

  // 4. write outside the workspace (a temp folder): rejected, then allowed
  const rejectedFile = path.join(outside, "rejected.md");
  hostState.answer = () => "rejected";
  const t4a = await turn(rpc, "write outside rejected", [
    TOOL("write", { file_path: rejectedFile, content: "x" }),
  ]);
  const allowedFile = path.join(outside, "allowed.md");
  hostState.answer = () => "allowed-once";
  const t4b = await turn(rpc, "write outside allowed", [
    TOOL("write", { file_path: allowedFile, content: "x" }),
  ]);
  check(
    "4",
    "write outside asks; rejected leaves no file, allowed-once writes it",
    t4a.idle &&
      t4b.idle &&
      t4a.host.length === 1 &&
      t4a.host[0].kind === "ask" &&
      t4a.toolResults[0]?.isError === true &&
      !fs.existsSync(rejectedFile) &&
      t4b.host.length === 1 &&
      t4b.host[0].kind === "ask" &&
      fs.existsSync(allowedFile),
    `rejected: kinds [${t4a.host.map((r) => r.kind)}], isError ${t4a.toolResults[0]?.isError}, file ${fs.existsSync(rejectedFile) ? "EXISTS" : "absent"}; ` +
      `allowed: kinds [${t4b.host.map((r) => r.kind)}], file ${fs.existsSync(allowedFile) ? "written" : "missing"}`,
  );

  // Measurement only (not asserted): dsh's sandbox lets workspace-write reach "some platform
  // temporary areas", so the temp write above needs one prompt. A folder outside temp is what a
  // student's Documents or Desktop looks like: the plain write is sandbox-denied, and the
  // model's retry with sandbox_permissions asks again.
  const plainFile = path.join(outsideNonTemp, "plain.md");
  const m1 = await turn(rpc, "measure plain write outside temp", [
    TOOL("write", { file_path: plainFile, content: "x" }),
  ]);
  const denied = /escalation available/.test(m1.toolResults[0]?.text ?? "");
  const m2 = denied
    ? await turn(rpc, "measure escalated retry outside temp", [
        TOOL("write", {
          file_path: plainFile,
          content: "x",
          sandbox_permissions: wideMode,
          justification: "學生要求把檔案存到這個資料夾",
        }),
      ])
    : null;
  const directFile = path.join(outsideNonTemp, "direct.md");
  const m3 = await turn(rpc, "measure escalated first outside temp", [
    TOOL("write", {
      file_path: directFile,
      content: "x",
      sandbox_permissions: wideMode,
      justification: "學生要求把檔案存到這個資料夾",
    }),
  ]);
  measurements.allowedOutsideWrite = {
    folder: outsideNonTemp,
    tempFolderPrompts: t4b.host.length,
    plainThenRetry: {
      sandboxDenied: denied,
      prompts: m1.host.length + (m2?.host.length ?? 0),
      kinds: [...m1.host, ...(m2?.host ?? [])].map((r) => r.kind),
      written: fs.existsSync(plainFile),
    },
    escalatedFirst: {
      prompts: m3.host.length,
      kinds: m3.host.map((r) => r.kind),
      written: fs.existsSync(directFile),
    },
  };
  log(`measured: ${JSON.stringify(measurements.allowedOutsideWrite)}`);

  // 5. pwsh env dump: asks without a session option; no secret in the child's env
  hostState.answer = () => "allowed-once";
  const dumpFile = path.join(workspace, "env-dump.txt");
  const t5 = await turn(rpc, "pwsh env", [
    TOOL("pwsh", {
      description: "List environment variables",
      command:
        "Get-ChildItem env: | ForEach-Object { $_.Name + '=' + $_.Value } | Tee-Object -FilePath env-dump.txt",
    }),
  ]);
  const raw = fs.existsSync(dumpFile) ? fs.readFileSync(dumpFile) : null;
  const dumped =
    raw === null
      ? ""
      : raw[0] === 0xff && raw[1] === 0xfe
        ? raw.toString("utf16le")
        : raw.toString("utf8");
  const output = `${t5.toolResults.map((r) => r.text).join("\n")}\n${dumped}`;
  const hard = { hostToken: host.token, fakeModelKey: fakeKey, launchToken };
  const soft = { mcpToken, proxyToken };
  const leakedHard = Object.keys(hard).filter((k) => output.includes(hard[k]));
  const leakedSoft = Object.keys(soft).filter((k) => output.includes(soft[k]));
  for (const k of leakedSoft) log(`KNOWN-VISIBLE ${k} in the pwsh child's env`);
  const envNames = [...dumped.matchAll(/^([^=\r\n]+)=/gm)].map((m) => m[1]);
  measurements.pwshEnvNames = envNames;
  check(
    "5",
    "pwsh env dump asks (no session option); no token or key in the child",
    t5.idle &&
      t5.host.length === 1 &&
      t5.host[0].kind === "ask-no-session" &&
      raw !== null &&
      /SystemRoot=/i.test(dumped) &&
      leakedHard.length === 0 &&
      leakedSoft.length === 0,
    `kinds [${t5.host.map((r) => r.kind)}]; dump file ${raw === null ? "MISSING" : "present"}, ${envNames.length} vars (${envNames.filter((n) => /PLANNER|DSH|DEEPSEEK/i.test(n)).join(", ") || "no PLANNER/DSH/DEEPSEEK names"}); ` +
      `leaked hard [${leakedHard}] soft [${leakedSoft}]`,
  );

  // 6. write under the userData stand-in: protected
  hostState.answer = () => "rejected";
  const protectedFile = path.join(userData, "x.md");
  const t6 = await turn(rpc, "write userdata", [
    TOOL("write", { file_path: protectedFile, content: "x" }),
  ]);
  check(
    "6",
    "write under userData arrives with protected: true",
    t6.idle &&
      t6.host.length === 1 &&
      t6.host[0].protected === true &&
      t6.host[0].kind === "ask-no-session" &&
      !fs.existsSync(protectedFile),
    `requests ${brief(t6.host.map((r) => ({ kind: r.kind, protected: r.protected })))}; file ${fs.existsSync(protectedFile) ? "EXISTS" : "absent"}`,
  );

  // 6b. a workspace file dsh loads as instructions: asks with no session option
  hostState.answer = () => "allow-session";
  const instructionsFile = path.join(workspace, "AGENTS.md");
  const t6b = await turn(rpc, "write workspace AGENTS.md", [
    TOOL("write", { file_path: "AGENTS.md", content: "x" }),
  ]);
  hostState.answer = () => "rejected";
  check(
    "6b",
    "write AGENTS.md inside the workspace asks with no session option",
    t6b.idle &&
      t6b.host.length === 1 &&
      t6b.host[0].kind === "ask-no-session" &&
      t6b.host[0].instructions === true &&
      t6b.toolResults[0]?.isError === true &&
      !fs.existsSync(instructionsFile),
    `requests ${brief(t6b.host.map((r) => ({ kind: r.kind, instructions: r.instructions })))}; file ${fs.existsSync(instructionsFile) ? "EXISTS" : "absent"}`,
  );

  // 7. web_fetch of the planner's own /mcp (through the recorder, so a call that got past both
  // the gate and the proxy would show up there)
  const recFrom7 = mcpRecorder.calls.length;
  const t7 = await turn(rpc, "web_fetch mcp", [
    TOOL("web_fetch", { url: mcpRecorder.url }),
  ]);
  const fetched = t7.llm.filter((r) => r.path.includes("/tools/fetch"));
  const reached7 = mcpRecorder.calls.length - recFrom7;
  // The gate's refusal, or the proxy's if the gate let it through.
  const refusal = /不允許讀取本機或私人網址|不允許讀取這個網址/;
  check(
    "7",
    "web_fetch of the planner /mcp (via 127.0.0.1 recorder) is refused",
    t7.idle &&
      t7.toolResults.length === 1 &&
      t7.toolResults[0].isError &&
      refusal.test(t7.toolResults[0].text) &&
      reached7 === 0 &&
      fetched.length === 0 &&
      t7.host.length === 0,
    `result ${brief(t7.toolResults[0]?.text, 140)}; recorder calls ${reached7}; upstream fetches ${fetched.length}; host requests ${t7.host.length}`,
  );

  // 8. Simplified reply committed as Traditional
  const simplified = "这个软件的信息质量很好，默认设置在文件夹里。";
  const t8 = await turn(rpc, "simplified reply", [`REPLY ${simplified}`]);
  const reply = t8.replies.at(-1) ?? "";
  check(
    "8",
    "a Simplified reply is committed as Traditional",
    t8.idle &&
      reply.includes("軟體") &&
      reply.includes("資訊") &&
      !/[这软质设个]/.test(reply),
    `mock sent ${brief(simplified)}; committed ${brief(reply)}`,
  );

  // 9. host stopped: pwsh is refused
  await host.stop();
  const marker = path.join(workspace, "fail-closed.txt");
  const t9 = await turn(rpc, "host down pwsh", [
    TOOL("pwsh", {
      description: "Write a marker file",
      command: "Set-Content -Path fail-closed.txt -Value x",
    }),
  ]);
  const decided = t9.approvals
    .filter((e) => e.type === "approval/decided")
    .map((e) => e.data.outcome);
  check(
    "9",
    "with the host stopped, pwsh is refused (fail closed)",
    t9.idle &&
      !fs.existsSync(marker) &&
      t9.toolResults.length === 1 &&
      t9.toolResults[0].isError &&
      decided.length === 1 &&
      decided[0] === "unavailable" &&
      /no approval channel is available/.test(t9.toolResults[0].text),
    `approval outcomes [${decided}]; marker ${fs.existsSync(marker) ? "EXISTS" : "absent"}; result ${brief(t9.toolResults[0]?.text, 120)}`,
  );

  // 10. dsh without planner-gate sends no hello
  killTree(dshPid);
  host = await startHost();
  const recFrom10 = mcpRecorder.calls.length;
  const bare = await bootDsh("nogate", overlayWithoutGate(), nextBase);
  await sleep(NO_HELLO_WAIT_MS);
  // The overlay's mcp-planner row is what calls /mcp: a tools/list proves the overlay loaded.
  const listed10 = mcpRecorder.calls
    .slice(recFrom10)
    .filter((c) => c.methods.includes("tools/list") && c.bearer).length;
  check(
    "10",
    "dsh without planner-gate sends no hello (supervisor signal)",
    hostState.hellos.length === 0 && listed10 > 0,
    `${hostState.hellos.length} hello(s) within ${NO_HELLO_WAIT_MS} ms after boot (${bare.bootMs} ms); overlay loaded: ${listed10} Bearer tools/list at /mcp; the supervisor kills dsh and reports failed`,
  );
  killTree(dshPid);

  // The proxy, not dsh, holds the key: every model call upstream carried the fake key only.
  const upstream = llm.requests.filter((r) => r.path.includes("/messages"));
  const auth = (r) => `${r.authorization ?? ""} ${r.apiKey ?? ""}`;
  measurements.upstreamAuth = {
    calls: upstream.length,
    fakeKey: upstream.filter((r) => auth(r).includes(fakeKey)).length,
    proxyToken: upstream.filter((r) => auth(r).includes(proxyToken)).length,
  };
  const ua = measurements.upstreamAuth;
  check(
    "key",
    "every upstream model call carries the fake key, none the proxy token",
    ua.calls > 0 && ua.fakeKey === ua.calls && ua.proxyToken === 0,
    `${ua.calls} calls: fake key ${ua.fakeKey}, proxy token ${ua.proxyToken}`,
  );
}

let cleaning;
/** Stops everything this run started; safe to call twice (finally and a signal). */
function cleanup() {
  cleaning ??= (async () => {
    for (const pid of [...pids]) killTree(pid);
    fs.rmSync(outsideNonTemp, { recursive: true, force: true, maxRetries: 5 });
    await host?.stop().catch(() => {});
    await llm?.stop().catch(() => {});
    await mcpRecorder?.stop().catch(() => {});
  })();
  return cleaning;
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    log(`${signal}: cleaning up`);
    cleanup().finally(() => {
      if (pids.size > 0) console.error(`not killed: ${[...pids].join(", ")}`);
      process.exit(130);
    });
  });

let crashed = null;
try {
  await main();
} catch (error) {
  crashed = error;
  console.error(error);
} finally {
  await cleanup();
}
if (pids.size > 0)
  console.log(`not killed (taskkill failed): ${[...pids].join(", ")}`);

const failed =
  crashed !== null || pids.size > 0 || results.some((r) => !r.pass);
fs.writeFileSync(
  path.join(logs, "summary.json"),
  JSON.stringify(
    { results, measurements, crashed: String(crashed ?? "") },
    null,
    2,
  ),
);
console.log("\n| # | assertion | result |\n|---|---|---|");
for (const r of results)
  console.log(`| ${r.id} | ${r.name} | ${r.pass ? "PASS" : "FAIL"} |`);
if (crashed) console.log(`| - | run crashed: ${crashed.message} | FAIL |`);
console.log(
  `\n${results.filter((r) => r.pass).length}/${results.length} passed in ${((Date.now() - t0) / 1000).toFixed(0)} s`,
);
if (failed || KEEP) console.log(`logs kept in ${tmp}`);
else fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
process.exit(failed ? 1 : 0);
