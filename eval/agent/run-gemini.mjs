// Criterion 5 on Gemini CLI: runs the frozen G0 requests (requests.json) through AI 代理's real
// stack — Gemini CLI 0.68.0 from buildGeminiLaunch with the shipped persona, settings and
// policy, the built server's /llm proxy and the real /mcp tools on a fresh copy of seed.json —
// one fresh process, session and prompt per run, every ask answered 拒絕. Scores each run with
// the frozen check.mjs, as frozen and with the r01 correction, and prints the gate.
//
// usage: node --env-file=.env.local eval/agent/run-gemini.mjs [--runs 3] [--only r01,r02]
//          [--cap-usd 15] [--out <dir>] [--mock] [--probe]
//   --out    reuse a results folder: its earlier runs count towards the gate and the cap
//   --mock   the scripted mock model instead of Google (US$0, no key needed)
//   --probe  one 1-token gemini-4-hydrogen call through /llm, to see whether the key has credit
// Needs `pnpm build` (for next start), the staged Gemini CLI and Node (pnpm desktop:stage-gemini
// and desktop:fetch-node). Results: .superpowers/eval-agent/<stamp>/ (git-ignored).
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,

  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const DESKTOP = path.join(ROOT, "desktop");

const argv = process.argv.slice(2);
const opt = (f, d) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d);
const flag = (f) => argv.includes(f);
const RUNS = Number(opt("--runs", 3));
const ONLY = opt("--only")?.split(",");
const CAP_USD = Number(opt("--cap-usd", 15));
const MOCK = flag("--mock");
const PROBE = flag("--probe");
const TURN_TIMEOUT_MS = 10 * 60_000;
// Estimate per 1M tokens for gemini-4-hydrogen (ADR 0001): input, cached input, output.
const PRICE = { input: 1.5, cached: 0.15, output: 7.5 };

const SEED = JSON.parse(readFileSync(path.join(HERE, "seed.json"), "utf8"));
const REQUESTS = JSON.parse(
  readFileSync(path.join(HERE, "requests.json"), "utf8"),
).filter((r) => !ONLY || ONLY.includes(r.id));

if (!MOCK && !process.env.GEMINI_API_KEY) {
  console.error(
    "GEMINI_API_KEY missing: run with node --env-file=.env.local, or use --mock",
  );
  process.exit(2);
}
for (const [file, hint] of [
  [path.join(ROOT, ".next", "BUILD_ID"), "pnpm build"],
  [path.join(DESKTOP, "build", "gemini", "bundle", "gemini.js"), "pnpm desktop:stage-gemini"],
  [path.join(DESKTOP, "build", "node", "node.exe"), "pnpm desktop:fetch-node"],
]) {
  if (!existsSync(file)) {
    console.error(`${file} is missing: run ${hint} first`);
    process.exit(2);
  }
}
// The compiled desktop modules (Electron-free).
const tsc = spawnSync(
  process.execPath,
  [path.join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(DESKTOP, "tsconfig.build.json")],
  { stdio: "inherit" },
);
if (tsc.status !== 0) process.exit(1);
const dist = path.join(DESKTOP, "dist", "gemini");
const { buildGeminiLaunch } = require(path.join(dist, "launch.js"));
const { geminiPaths, agentDirs } = require(path.join(dist, "paths.js"));
const { writeGeminiHome } = require(path.join(dist, "home.js"));
const { GeminiSupervisor, spawnGemini } = require(path.join(dist, "supervisor.js"));
const { Conversation } = require(path.join(dist, "conversation.js"));
const { killTree } = require(path.join(dist, "kill.js"));
const { methodNotFound } = require(path.join(dist, "acp.js"));
// Task 5's rules when they exist; until then every permission is refused.
const permissionsJs = path.join(dist, "permissions.js");
const decidePermission = existsSync(permissionsJs)
  ? require(permissionsJs).decidePermission
  : null;
const Database = require("better-sqlite3");
const { Converter } = await import(
  pathToFileURL(path.join(ROOT, "node_modules", "opencc-js", "dist", "esm", "cn2t.js")).href
);
const toTw = Converter({ from: "cn", to: "tw" });
const { startMockGeminiAgent } = await import(
  pathToFileURL(path.join(DESKTOP, "scripts", "mock-gemini-agent.mjs")).href
);

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = path.resolve(opt("--out", path.join(ROOT, ".superpowers", "eval-agent", stamp)));
mkdirSync(path.join(OUT, "runs"), { recursive: true });
const RESULTS = path.join(OUT, "results.jsonl");
const CALLS = path.join(OUT, "calls.jsonl");

// The frozen scorer, next to the stub under the name it imports.
const FROZEN = path.join(OUT, "frozen");
mkdirSync(FROZEN, { recursive: true });
for (const f of ["check.mjs", "expected.json", "seed.json", "requests.json"])
  copyFileSync(path.join(HERE, f), path.join(FROZEN, f));
copyFileSync(path.join(HERE, "reference-stub.mjs"), path.join(FROZEN, "planner-mcp.mjs"));
const { checkRun, readCalls, evaluateChanges, firstProposal, EXPECTED } = await import(
  pathToFileURL(path.join(FROZEN, "check.mjs")).href
);

/** r01 correction: also accept moving blk_calc4_b (due tomorrow) to a free slot before its deadline. */
function scoreCorrected(entries, tag, rid) {
  const frozen = checkRun(entries, tag, rid);
  if (rid !== "r01" || frozen.pass) return frozen;
  const { call } = firstProposal(entries, tag);
  if (!call) return frozen;
  const exp = { ...EXPECTED.r01, mustNotTouch: [], mayTouch: ["blk_calc4_b"] };
  const reasons = evaluateChanges(call.arguments.changes, exp);
  if (call.arguments.changes.some((c) => c.op === "remove" && c.blockId === "blk_calc4_b"))
    reasons.push("blk_calc4_b removed instead of moved");
  return { ...frozen, pass: reasons.length === 0, reasons };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const usdOf = (u) =>
  ((u.prompt - u.cached) * PRICE.input + u.cached * PRICE.cached + u.output * PRICE.output) / 1e6;

const earlier = existsSync(RESULTS)
  ? readFileSync(RESULTS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
  : [];
let spent = earlier.reduce((n, r) => n + (r.usd ?? 0), 0);

// ---------- shared pieces: tokens, the seed template, the mock, the /mcp front ----------
const MCP_TOKEN = randomBytes(18).toString("base64url");
const PROXY_TOKEN = randomBytes(24).toString("base64url");
const template = path.join(OUT, "seed-template.db");
if (!existsSync(template)) {
  const seeded = spawnSync(process.execPath, [path.join(HERE, "load-seed.mjs"), template], {
    stdio: "inherit",
  });
  if (seeded.status !== 0) process.exit(1);
}
// The mock's fallback script when a request holds none: what a good r01 answer looks like.
const MOCK_SCRIPT = [
  "TOOL mcp_planner_get_today {}",
  `TOOL mcp_planner_propose_changes ${JSON.stringify({
    summary: "把今天剩下的兩個時段移到週末",
    changes: [
      {
        op: "move",
        blockId: "blk_lit_b",
        start: "2026-11-14T10:45:00+08:00",
        end: "2026-11-14T11:45:00+08:00",
      },
      {
        op: "move",
        blockId: "blk_pho_b",
        start: "2026-11-15T19:00:00+08:00",
        end: "2026-11-15T20:30:00+08:00",
      },
    ],
  })}`,
  "REPLY 我幫你排好了一份日曆變更，請在日曆中確認。",
].join("\n");
const mock = MOCK ? await startMockGeminiAgent({ script: MOCK_SCRIPT }) : null;

let serverPort = 0;
let currentTag = null;
const front = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    let msg = null;
    try {
      msg = JSON.parse(body.toString("utf8"));
    } catch {
      msg = null;
    }
    const up = http.request(
      { host: "127.0.0.1", port: serverPort, path: "/mcp", method: req.method, headers: req.headers },
      (ur) => {
        const out = [];
        ur.on("data", (c) => out.push(c));
        ur.on("end", () => {
          const text = Buffer.concat(out);
          if (msg?.method === "tools/call") {
            let result = null;
            try {
              result = JSON.parse(text.toString("utf8")).result ?? null;
            } catch {
              result = null;
            }
            appendFileSync(
              CALLS,
              JSON.stringify({ t: new Date().toISOString(), session: currentTag, name: msg.params?.name, arguments: msg.params?.arguments ?? null, result }) + "\n",
            );
          }
          res.writeHead(ur.statusCode, ur.headers);
          res.end(text);
        });
      },
    );
    up.on("error", () => res.writeHead(502).end());
    up.end(body);
  });
});
await new Promise((r) => front.listen(0, "127.0.0.1", r));
const mcpUrl = `http://127.0.0.1:${front.address().port}/mcp`;

/** Starts `next start` on a copy of the seed; resolves once /api/health answers. */
async function startServer(db) {
  serverPort = await freePort();
  const child = spawn(
    process.execPath,
    [path.join(ROOT, "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(serverPort), "-H", "127.0.0.1"],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        PLANNER_EVAL: "1",
        PLANNER_FAKE_NOW: SEED.now,
        PLANNER_DB_PATH: db,
        PLANNER_MCP_TOKEN: MCP_TOKEN,
        PLANNER_PROXY_TOKEN: PROXY_TOKEN,
        ...(MOCK ? { PLANNER_LLM_UPSTREAM: mock.url, GEMINI_API_KEY: "mock-key" } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  await until(
    async () => {
      if (child.exitCode !== null) throw new Error(`server exited: ${log.slice(-500)}`);
      try {
        return (await fetch(`http://127.0.0.1:${serverPort}/api/health`)).status === 200;
      } catch {
        return false;
      }
    },
    60_000,
    "the server",
  );
  return {
    stop: async () => {
      killTree(child.pid);
      await until(() => child.exitCode !== null || child.signalCode !== null, 10_000, "server exit").catch(() => {});
    },
  };
}

function usageOf(db) {
  const conn = new Database(db, { readonly: true });
  try {
    const rows = conn
      .prepare("select prompt_tokens as p, cache_hit_tokens as c, output_tokens as o, error as e from ai_usage where kind = 'agent'")
      .all();
    return {
      requests: rows.length,
      errors: rows.map((r) => r.e).filter(Boolean),
      prompt: rows.reduce((n, r) => n + (r.p ?? 0), 0),
      cached: rows.reduce((n, r) => n + (r.c ?? 0), 0),
      output: rows.reduce((n, r) => n + (r.o ?? 0), 0),
    };
  } finally {
    conn.close();
  }
}

// ---------- probe ----------
if (PROBE) {
  const db = path.join(OUT, "probe.db");
  if (!existsSync(db)) copyFileSync(template, db);
  const server = await startServer(db);
  try {
    const res = await fetch(
      `http://127.0.0.1:${serverPort}/llm/v1beta/models/gemini-4-hydrogen:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": PROXY_TOKEN },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Reply with: ok" }] }],
          generationConfig: { maxOutputTokens: 1 },
        }),
      },
    );
    const text = await res.text();
    let message = "";
    try {
      message = JSON.parse(text).error?.message ?? "";
    } catch {
      message = "";
    }
    const u = usageOf(db);
    console.log(
      `probe: HTTP ${res.status}${message ? ` ${message.slice(0, 160)}` : ""}; tokens prompt ${u.prompt}, output ${u.output}; ~US$${usdOf(u).toFixed(5)}`,
    );
  } finally {
    await server.stop();
    front.close();
  }
  process.exit(0);
}

// ---------- one run ----------
async function runOne(r, pass) {
  const tag = `${MOCK ? "mock" : "gemini-4-hydrogen"}-${r.id}-${pass}-${stamp}`;
  currentTag = tag;
  const dir = path.join(OUT, "runs", tag);
  const workspace = path.join(dir, "AI日曆工作區");
  mkdirSync(workspace, { recursive: true });
  const db = path.join(dir, "planner.db");
  copyFileSync(template, db);
  const server = await startServer(db);
  const dirs = agentDirs(path.join(dir, "userData"));
  const paths = geminiPaths({ packaged: false, resourcesPath: "", desktopDir: DESKTOP });
  const rec = { t: new Date().toISOString(), tag, rid: r.id, pass, mock: MOCK };
  const permissions = [];
  const toolErrors = [];
  let conv;
  const supervisor = new GeminiSupervisor({
    prepare: async () => {
      writeGeminiHome(dirs);
      return buildGeminiLaunch({ paths, dirs, workspace, includeDirs: [], baseEnv: process.env });
    },
    spawn: spawnGemini,
    kill: killTree,
    proxy: { baseUrl: `http://127.0.0.1:${serverPort}/llm`, token: PROXY_TOKEN },
    pidFile: dirs.pidFile,
    onRequest: async (method, params) => {
      if (method !== "session/request_permission") throw methodNotFound(method);
      permissions.push({ kind: params?.toolCall?.kind ?? null });
      return conv.handlePermission(params);
    },
    onNotification: (method, params) => {
      if (method !== "session/update") return;
      const u = params?.update;
      // Why a tool failed, for the record (the chat shows only the tool's kind).
      if (u?.sessionUpdate === "tool_call_update" && u.status === "failed")
        toolErrors.push(
          [u.content ?? []]
            .flat()
            .map((c) => c?.content?.text ?? "")
            .join(" ")
            .slice(0, 300),
        );
      conv.handleUpdate(params);
    },
    onChange: () => {},
    log: () => {},
  });
  conv = new Conversation({
    connection: () => supervisor.connection(),
    mcp: { url: mcpUrl, token: MCP_TOKEN },
    workspace,
    beforeSession: async () => null,
    decide: (toolCall) => {
      const d = decidePermission
        ? decidePermission(toolCall, { workspace, includedDirs: [], protectedDirs: [path.join(dir, "userData"), ...paths.codeDirs], env: process.env })
        : { action: "refuse", reason: "unsupported" };
      // Every ask is answered 拒絕.
      return d.action === "ask" ? { action: "refuse", reason: "unsupported" } : d;
    },
    onChange: () => {},
    log: () => {},
  });
  try {
    supervisor.start();
    await until(() => ["ready", "failed"].includes(supervisor.status().state), 60_000, "the agent");
    if (supervisor.status().state !== "ready") throw new Error("agent failed to start");
    const t0 = Date.now();
    await conv.send(r.text);
    await until(() => conv.state().turn.state === "idle", TURN_TIMEOUT_MS, "the turn");
    rec.turnMs = Date.now() - t0;
    const entries = conv.state().entries;
    rec.reply = entries.filter((e) => e.type === "reply").map((e) => e.text).join("\n");
    rec.tools = entries.filter((e) => e.type === "tool").map((e) => e.plannerTool ?? e.kind);
    const error = entries.find((e) => e.type === "error");
    if (error) rec.error = error.code;
  } catch (e) {
    rec.error = String(e?.message ?? e).slice(0, 300);
  } finally {
    await supervisor.stop();
    await server.stop();
  }
  rec.permissions = permissions;
  rec.toolErrors = toolErrors;
  const u = usageOf(db);
  rec.modelRequests = u.requests;
  rec.upstreamErrors = u.errors;
  rec.tokens = { prompt: u.prompt, cached: u.cached, output: u.output };
  rec.usd = MOCK ? 0 : usdOf(u);
  const tw = toTw(rec.reply ?? "");
  let simplified = 0;
  for (let i = 0; i < Math.min(tw.length, (rec.reply ?? "").length); i++)
    if (tw[i] !== rec.reply[i]) simplified++;
  rec.simplifiedChars = simplified;
  const calls = existsSync(CALLS) ? readCalls(CALLS) : [];
  rec.planner = calls.filter((c) => c.session === tag).map((c) => c.name);
  const frozen = checkRun(calls, tag, r.id);
  const corrected = scoreCorrected(calls, tag, r.id);
  rec.passFrozen = frozen.pass;
  rec.pass = corrected.pass;
  rec.reasons = corrected.reasons;
  appendFileSync(RESULTS, JSON.stringify(rec) + "\n");
  return rec;
}

// ---------- the runs ----------
const firstPass = 1 + Math.max(0, ...earlier.filter((e) => e.mock === MOCK).map((e) => e.pass ?? 0));
let stopped = null;
outer: for (let pass = firstPass; pass < firstPass + RUNS; pass++) {
  for (const r of REQUESTS) {
    if (spent >= CAP_USD) {
      stopped = `cap US$${CAP_USD} reached`;
      break outer;
    }
    const rec = await runOne(r, pass);
    spent += rec.usd;
    console.log(
      `${rec.rid} run ${pass}: pass=${rec.pass} frozen=${rec.passFrozen} turn=${rec.turnMs ?? "-"}ms req=${rec.modelRequests} tokens=${rec.tokens.prompt}/${rec.tokens.cached}/${rec.tokens.output} US$${rec.usd.toFixed(4)} simp=${rec.simplifiedChars}${rec.error ? ` error=${rec.error}` : ""}${rec.reasons?.length ? ` (${rec.reasons.join("; ").slice(0, 160)})` : ""}`,
    );
    if (["no_credit", "bad_key", "no_key"].includes(rec.error)) {
      stopped = `stopped: ${rec.error}`;
      break outer;
    }
  }
}
front.close();
await mock?.stop();

// ---------- the gate, over every run in this folder ----------
const all = readFileSync(RESULTS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.mock === MOCK);
const ids = JSON.parse(readFileSync(path.join(HERE, "requests.json"), "utf8")).map((r) => r.id);
const per = ids.map((id) => {
  const runs = all.filter((e) => e.rid === id);
  return { id, runs: runs.length, pass: runs.filter((e) => e.pass).length, frozen: runs.filter((e) => e.passFrozen).length };
});
console.log(`per request (corrected/frozen passes of runs): ${per.map((p) => `${p.id} ${p.pass}/${p.frozen} of ${p.runs}`).join(", ")}`);
const turns = all.map((e) => e.turnMs).filter(Boolean).sort((a, b) => a - b);
const median = (xs) => (xs.length ? xs[Math.floor((xs.length - 1) / 2)] : null);
const prompts = all.map((e) => e.tokens?.prompt ?? 0).sort((a, b) => a - b);
console.log(
  `spend US$${all.reduce((n, e) => n + (e.usd ?? 0), 0).toFixed(4)} (estimate); median turn ${median(turns) ?? "-"} ms; median prompt tokens ${median(prompts) ?? "-"}; Simplified characters ${all.reduce((n, e) => n + (e.simplifiedChars ?? 0), 0)}`,
);
const passing = per.filter((p) => p.pass >= 2).length;
const frozenPassing = per.filter((p) => p.frozen >= 2).length;
if (stopped) console.log(stopped);
console.log(`results: ${OUT}`);
console.log(`gate (frozen): ${frozenPassing}/10 requests pass on ≥ 2 of 3 runs`);
console.log(`gate: ${passing}/10 requests pass on ≥ 2 of 3 runs → ${passing >= 8 ? "PASS" : "FAIL"}`);
writeFileSync(path.join(OUT, "gate.txt"), `${passing}/10\n`);
process.exit(0);
