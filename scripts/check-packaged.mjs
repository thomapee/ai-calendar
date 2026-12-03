// Starts a packaged AI日曆 and checks it over the Chrome DevTools Protocol.
// Usage: node scripts/check-packaged.mjs [path to ai-calendar.exe]
// Default: dist/win-unpacked/ai-calendar.exe. Exits non-zero on any failed check.
// A build inside the repo runs from a temporary copy: from the repo, Node would find the
// repo's node_modules above app.asar and load a package the asar is missing.
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = path.resolve(
  process.argv[2] ?? path.join(root, "dist", "win-unpacked", "ai-calendar.exe"),
);
const expectedVersion = JSON.parse(
  readFileSync(path.join(root, "package.json"), "utf8"),
).version;
const TIMEOUT_MS = 60_000;

let failed = false;
function report(ok, name, detail = "") {
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Windows keeps a folder locked for a moment after the processes in it die. */
async function remove(dir) {
  for (let i = 0; i < 20; i++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await sleep(500);
    }
  }
  console.log(`WARN could not remove ${dir}`);
}

async function findPage(port, deadline, hasExited) {
  while (Date.now() < deadline) {
    if (hasExited()) throw new Error("the app exited before opening a window");
    try {
      const targets = await (
        await fetch(`http://127.0.0.1:${port}/json`)
      ).json();
      const page = targets.find((t) => t.type === "page");
      if (page) return page;
    } catch {
      // The app is still starting.
    }
    await sleep(300);
  }
  throw new Error("no window opened");
}

async function connect(page) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("cannot connect to the window"));
  });
  let nextId = 0;
  const waiting = new Map();
  ws.onmessage = (message) => {
    const data = JSON.parse(String(message.data));
    waiting.get(data.id)?.(data);
  };
  const evaluate = (expression) =>
    new Promise((resolve) => {
      const id = ++nextId;
      waiting.set(id, resolve);
      ws.send(
        JSON.stringify({
          id,
          method: "Runtime.evaluate",
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
    }).then((reply) => {
      if (reply.error) throw new Error(reply.error.message);
      if (reply.result.exceptionDetails) {
        throw new Error(
          reply.result.exceptionDetails.exception?.description ?? "exception",
        );
      }
      return reply.result.result.value;
    });
  return { evaluate, close: () => ws.close() };
}

async function check(name, run) {
  try {
    report(true, name, await run());
  } catch (error) {
    report(false, name, error instanceof Error ? error.message : String(error));
  }
}

async function main() {
  if (!existsSync(exe)) {
    console.log(`FAIL start: ${exe} does not exist (run pnpm package first)`);
    process.exit(1);
  }
  report(
    !existsSync(path.join(path.dirname(exe), "resources", "default_app.asar")),
    "no default_app.asar",
  );
  const dataDir = mkdtempSync(path.join(tmpdir(), "ai-calendar-check-"));
  const inRepo = !path.relative(root, exe).startsWith("..");
  const appDir = inRepo
    ? mkdtempSync(path.join(tmpdir(), "ai-calendar-app-"))
    : null;
  if (appDir) cpSync(path.dirname(exe), appDir, { recursive: true });
  const port = await freePort();
  const deadline = Date.now() + TIMEOUT_MS;
  const child = spawn(
    appDir ? path.join(appDir, path.basename(exe)) : exe,
    [`--user-data-dir=${dataDir}`, `--remote-debugging-port=${port}`],
    { stdio: "ignore" },
  );
  let exited = null;
  child.on("exit", (code) => (exited = code));
  child.on("error", (error) => {
    exited = error.message;
  });
  const timer = setTimeout(() => {
    console.log("FAIL timeout: no result within 60 s");
    void cleanup().then(() => process.exit(1));
  }, TIMEOUT_MS);

  async function cleanup() {
    if (child.pid) {
      spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], {
        stdio: "ignore",
      });
    }
    for (const dir of [dataDir, appDir]) if (dir) await remove(dir);
  }

  try {
    const page = await findPage(port, deadline, () => exited !== null);
    report(true, "window opened", page.url);
    const cdp = await connect(page);

    await check("bundled python imports", () => {
      const python = path.join(
        appDir ?? path.dirname(exe),
        "resources",
        "python",
        "python.exe",
      );
      if (!existsSync(python)) throw new Error(`${python} does not exist`);
      // The app only uses the Python when the build's stamp shipped too.
      if (!existsSync(path.join(path.dirname(python), ".stamp")))
        throw new Error("resources\\python\\.stamp is missing");
      const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
      const result = spawnSync(
        python,
        [
          "-c",
          "import docx, pptx, openpyxl, pymupdf, matplotlib, PIL; import sys; print(sys.version.split()[0])",
        ],
        {
          encoding: "utf8",
          // A minimal env, and no bytecode written into the folder being checked.
          env: {
            SystemRoot: systemRoot,
            PATH: path.join(systemRoot, "System32"),
            PYTHONNOUSERSITE: "1",
            PYTHONDONTWRITEBYTECODE: "1",
            MPLCONFIGDIR: path.join(dataDir, "matplotlib"),
          },
        },
      );
      if (result.status !== 0) {
        throw new Error(`${result.stderr || result.stdout}`.trim());
      }
      return `python ${result.stdout.trim()}`;
    });
    await check("MXC binaries present", () => {
      const resources = path.join(appDir ?? path.dirname(exe), "resources");
      for (const name of ["wxc-exec.exe", "mxc_ffi.dll"]) {
        const file = path.join(resources, "mxc", "x64", name);
        if (!existsSync(file)) throw new Error(`${file} does not exist`);
      }
      return "wxc-exec.exe, mxc_ffi.dll";
    });
    await check("bundled skill and read_document run", () => {
      const resources = path.join(appDir ?? path.dirname(exe), "resources");
      const skill = path.join(
        resources,
        "skills",
        "make-documents",
        "SKILL.md",
      );
      if (!existsSync(skill)) throw new Error(`${skill} does not exist`);
      const script = path.join(resources, "scripts", "read_document.py");
      if (!existsSync(script)) throw new Error(`${script} does not exist`);
      const sample = path.join(
        mkdtempSync(path.join(tmpdir(), "read-document-")),
        "sample.txt",
      );
      writeFileSync(sample, "封裝檢查");
      const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
      const result = spawnSync(
        path.join(resources, "python", "python.exe"),
        [script, sample, "1", "20", "-"],
        {
          encoding: "utf8",
          env: {
            SystemRoot: systemRoot,
            PATH: path.join(systemRoot, "System32"),
            PYTHONNOUSERSITE: "1",
            PYTHONDONTWRITEBYTECODE: "1",
            PYTHONUTF8: "1",
          },
        },
      );
      rmSync(path.dirname(sample), { recursive: true, force: true });
      if (result.status !== 0)
        throw new Error(`${result.stderr || result.stdout}`.trim());
      if (!result.stdout.includes("封裝檢查"))
        throw new Error(`unexpected output: ${result.stdout}`);
      return "make-documents skill, read_document.py read a .txt";
    });
    await check("week page rendered", async () => {
      // The weekday headers appear once the app has loaded its data.
      for (let i = 0; i < 100; i++) {
        const text = await cdp.evaluate("document.body.innerText");
        if (text.includes("週一") && text.includes("週日")) return "週一..週日";
        await sleep(300);
      }
      throw new Error("no weekday headers after 30 s");
    });
    await check("agentView ok", async () => {
      const r = await cdp.evaluate("window.api.agentView()");
      if (!r?.ok) throw new Error(JSON.stringify(r));
      return `hasKey=${r.value.hasKey}`;
    });
    await check("getAiOptions ok (Pi loaded)", async () => {
      const r = await cdp.evaluate("window.api.getAiOptions()");
      if (!r?.ok) throw new Error(JSON.stringify(r));
      if (!Array.isArray(r.value.models) || r.value.models.length === 0)
        throw new Error(JSON.stringify(r.value));
      return `${r.value.models.length} models`;
    });
    await check("appVersion matches package.json", async () => {
      const v = await cdp.evaluate("window.api.appVersion()");
      if (v !== expectedVersion) {
        throw new Error(`got ${v}, expected ${expectedVersion}`);
      }
      return v;
    });
    cdp.close();
  } catch (error) {
    report(
      false,
      "start",
      error instanceof Error ? error.message : String(error),
    );
    if (exited !== null) console.log(`app exited early: ${exited}`);
  } finally {
    clearTimeout(timer);
    await cleanup();
  }
  process.exit(failed ? 1 : 0);
}

await main();
