import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import {
  execFileSync,
  spawn,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import packageJson from "../package.json";

const unpacked = path.resolve("desktop/release/win-unpacked");
const shippedExe = path.join(unpacked, "student-planner.exe");

// Electron fuse wire (see @electron/fuses): a sentinel, a version byte, a length byte, then one
// byte per fuse, "0" off and "1" on.
const SENTINEL = Buffer.from("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX");
const FUSE = {
  runAsNode: 0,
  enableNodeOptionsEnvironmentVariable: 2,
  enableNodeCliInspectArguments: 3,
  onlyLoadAppFromAsar: 5,
} as const;
const ON = 0x31;
const OFF = 0x30;

function fuseOffset(exe: Buffer): number {
  const at = exe.indexOf(SENTINEL);
  if (at === -1) throw new Error("No Electron fuse wire in the executable.");
  return at + SENTINEL.length + 2;
}

type TestHooks = {
  port: number;
  serverPid: number;
  token: string;
  mcpToken: string;
};

const FAKE_KEY = "sk-smoke-test-0123456789abcdef";

// Playwright drives the app through the main-process inspector, which the shipped exe's fuses
// switch off. The specs run a copy that differs only in that one fuse.
let root: string;
let testExe: string;
let userData: string;
const output: string[] = [];

function env(dataDir: string): Record<string, string> {
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) base[k] = v;
  }
  return { ...base, PLANNER_TEST: "1", PLANNER_USER_DATA: dataDir };
}

async function launch(dataDir: string): Promise<ElectronApplication> {
  const app = await electron.launch({
    executablePath: testExe,
    env: env(dataDir),
    timeout: 60_000,
  });
  // Capture starts only once launch() resolves: lines logged before that are not scanned.
  const proc = app.process();
  proc.stdout?.on("data", (d: Buffer) => output.push(d.toString("utf8")));
  proc.stderr?.on("data", (d: Buffer) => output.push(d.toString("utf8")));
  return app;
}

async function hooks(app: ElectronApplication): Promise<TestHooks> {
  let found: TestHooks | null = null;
  await expect
    .poll(
      async () => {
        found = await app.evaluate(
          () =>
            (globalThis as { __plannerTest?: TestHooks }).__plannerTest ?? null,
        );
        return found;
      },
      { timeout: 60_000 },
    )
    .toBeTruthy();
  return found!;
}

function request(
  port: number,
  headers: Record<string, string>,
  urlPath = "/",
): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: urlPath, headers },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** Resolves with the exit code, or "timeout" (after killing the process) if it is still running. */
function exitWithin(
  child: ChildProcessWithoutNullStreams,
  ms: number,
): Promise<number | null | "timeout"> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill();
      resolve("timeout");
    }, ms);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

function isRunning(pid: number): boolean {
  const out = execFileSync(
    "tasklist",
    ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"],
    { encoding: "utf8" },
  );
  return out.includes(`"${pid}"`);
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name));
}

async function openSettings(page: Page, port: number): Promise<void> {
  await page.goto(`http://127.0.0.1:${port}/settings`);
  await expect(page.getByRole("heading", { name: "設定" })).toBeVisible();
}

test.beforeAll(() => {
  if (!existsSync(shippedExe)) {
    throw new Error(
      `${shippedExe} is missing. Run \`pnpm desktop:package\` first.`,
    );
  }
  root = mkdtempSync(path.join(os.tmpdir(), "planner-smoke-"));
  // A CJK install path, like C:\Users\王小明\AppData\Local\Programs\…: resourcesPath, the server
  // cwd, the better-sqlite3 binary and the startup-error page's file URL all sit under it.
  const appDir = path.join(root, "中文 安裝", "app");
  testExe = path.join(appDir, "student-planner.exe");
  userData = path.join(root, "中文 使用者", "userData");
  cpSync(unpacked, appDir, { recursive: true });
  const exe = readFileSync(testExe);
  exe[fuseOffset(exe) + FUSE.enableNodeCliInspectArguments] = ON;
  writeFileSync(testExe, exe);
  mkdirSync(userData, { recursive: true });
});

test.afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

test("the shipped build has its fuses set and no node_modules in app.asar", () => {
  const exe = readFileSync(shippedExe);
  const at = fuseOffset(exe);
  expect(exe[at + FUSE.runAsNode]).toBe(OFF);
  expect(exe[at + FUSE.enableNodeOptionsEnvironmentVariable]).toBe(OFF);
  expect(exe[at + FUSE.enableNodeCliInspectArguments]).toBe(OFF);
  expect(exe[at + FUSE.onlyLoadAppFromAsar]).toBe(ON);

  // asar layout: a 16-byte pickle prefix, the header JSON's length at byte 12, then the JSON.
  const asar = readFileSync(path.join(unpacked, "resources", "app.asar"));
  const header = asar.subarray(16, 16 + asar.readUInt32LE(12)).toString();
  expect(header).not.toContain("node_modules");
  const { files } = JSON.parse(header) as { files: Record<string, unknown> };
  expect(Object.keys(files).sort()).toEqual(["desktop", "package.json"]);
});

test("the shipped exe refuses to start with remote debugging", async () => {
  const child = spawn(shippedExe, ["--remote-debugging-port=0"], {
    stdio: "pipe",
  });
  child.stdout.on("data", (d: Buffer) => output.push(d.toString("utf8")));
  child.stderr.on("data", (d: Buffer) => output.push(d.toString("utf8")));
  // Exit code 1 is the refusal; the single-instance path would exit 0.
  expect(await exitWithin(child, 10_000)).toBe(1);
});

test.describe.serial("packaged app", () => {
  let app: ElectronApplication | undefined;
  let page: Page;
  let first: TestHooks;
  let second: TestHooks;

  test.afterAll(async () => {
    await app?.close();
  });

  test("opens the week view titled 學習排程 and shows the version", async () => {
    app = await launch(userData);
    first = await hooks(app);
    page = await app.firstWindow();
    await expect(page.getByTestId("day-column")).toHaveCount(7);
    await expect
      .poll(() =>
        app!.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]?.getTitle(),
        ),
      )
      .toBe("學習排程");
    expect(
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu() === null),
    ).toBe(true);

    await openSettings(page, first.port);
    await expect(
      page.getByText(`版本 ${packageJson.version}`, { exact: true }),
    ).toBeVisible();
  });

  test("the server refuses requests without the token or with a foreign Host", async () => {
    const bare = await fetch(`http://127.0.0.1:${first.port}/`);
    expect(bare.status).toBe(403);
    expect(
      await request(first.port, {
        host: `evil.example:${first.port}`,
        "x-planner-token": first.token,
      }),
    ).toBe(403);
    // Control: the same request with the right Host gets through.
    expect(
      await request(first.port, {
        host: `127.0.0.1:${first.port}`,
        "x-planner-token": first.token,
      }),
    ).toBe(200);
  });

  test("the agent endpoint answers with the MCP token and refuses without it", async () => {
    const url = `http://127.0.0.1:${first.port}/mcp`;
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    const post = (headers: Record<string, string>) =>
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
      });

    // No launch token is sent: /mcp is the agent's door and has its own Bearer token.
    const ok = await post({ authorization: `Bearer ${first.mcpToken}` });
    expect(ok.status).toBe(200);
    const answer = (await ok.json()) as {
      result: { serverInfo: { name: string } };
    };
    expect(answer.result.serverInfo.name).toBe("planner");
    expect((await post({})).status).toBe(401);
    expect((await post({ authorization: "Bearer wrong" })).status).toBe(401);
    // The Host rule still applies, even with the right token.
    expect(
      await request(
        first.port,
        {
          host: `evil.example:${first.port}`,
          authorization: `Bearer ${first.mcpToken}`,
        },
        "/mcp",
      ),
    ).toBe(403);
  });

  test("a second instance exits on its own and the window count stays 1", async () => {
    // The test hooks need the Node inspector; without them this instance would use the real
    // userData and never meet the first instance's lock.
    const child = spawn(testExe, ["--inspect=0"], {
      env: { ...process.env, PLANNER_TEST: "1", PLANNER_USER_DATA: userData },
      stdio: "pipe",
    });
    child.stdout.on("data", (d: Buffer) => output.push(d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => output.push(d.toString("utf8")));
    expect(await exitWithin(child, 10_000)).toBe(0);
    expect(
      await app!.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
      ),
    ).toBe(1);
    expect(app!.windows()).toHaveLength(1);
  });

  test("a saved key survives a relaunch", async () => {
    await page.getByLabel("DeepSeek API 金鑰").fill(FAKE_KEY);
    await page.getByRole("button", { name: "儲存", exact: true }).click();
    await expect(page.getByText("已設定", { exact: true })).toBeVisible();

    await app!.close();
    app = undefined;
    await expect.poll(() => isRunning(first.serverPid)).toBe(false);

    app = await launch(userData);
    second = await hooks(app);
    page = await app.firstWindow();
    await expect(page.getByTestId("day-column")).toHaveCount(7);
    await openSettings(page, second.port);
    await expect(page.getByText("已設定", { exact: true })).toBeVisible();
  });

  test("closing the app stops the server process", async () => {
    expect(isRunning(second.serverPid)).toBe(true);
    await app!.close();
    app = undefined;
    await expect.poll(() => isRunning(second.serverPid)).toBe(false);
  });

  test("neither the key nor a launch token reaches userData or the output", () => {
    // Runs after the app has closed: Chromium keeps some userData files locked while it runs.
    expect(existsSync(path.join(userData, "deepseek-key.bin"))).toBe(true);
    // The diagnostics log is one of the scanned files; it holds both processes' output.
    const log = readFileSync(path.join(userData, "logs", "main.log"), "utf8");
    expect(log).toContain("[main] Starting version");
    expect(log).toContain("[server] ");
    const secrets = [
      FAKE_KEY,
      first.token,
      second.token,
      first.mcpToken,
      second.mcpToken,
    ];
    for (const file of filesUnder(userData)) {
      const bytes = readFileSync(file);
      for (const secret of secrets) {
        for (const encoding of ["utf8", "utf16le"] as const) {
          expect(
            bytes.includes(Buffer.from(secret, encoding)),
            `${file} contains a secret (${encoding})`,
          ).toBe(false);
        }
      }
    }
    const captured = output.join("");
    for (const secret of secrets) {
      expect(captured.includes(secret), "stdout/stderr has a secret").toBe(
        false,
      );
    }
  });
});

test("a database that cannot be migrated shows the packaged startup-error page", async () => {
  const brokenData = path.join(root, "中文 損壞", "userData");
  mkdirSync(brokenData, { recursive: true });
  writeFileSync(path.join(brokenData, "planner.db"), "this is not a database");
  const app = await launch(brokenData);
  try {
    const page = await app.firstWindow();
    await expect(page).toHaveTitle("資料庫更新失敗");
    expect(page.url()).toMatch(
      /^file:\/\/\/.*\/resources\/app\.asar\/desktop\/static\/startup-error\.html\?/,
    );
    const pageFile = fileURLToPath(new URL(page.url()));
    expect(pageFile).toBe(
      path.join(
        path.dirname(testExe),
        "resources",
        "app.asar",
        "desktop",
        "static",
        "startup-error.html",
      ),
    );
    await expect(page.locator("#db")).toHaveText(
      path.join(brokenData, "planner.db"),
    );
  } finally {
    await app.close();
  }
});
