import {
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { connectDsh, type DshRpc } from "../desktop/src/dsh/rpc";
import {
  filesUnder,
  findSecrets,
  hooks,
  killStarted,
  launchApp,
  launchEnv,
  prepareTestCopy,
  processTree,
  shippedExe,
  survivors,
  type ProcessInfo,
  type TestHooks,
} from "./packaged";

// The embedded agent end to end in the packaged app (plan Task 10). The model is the scripted
// mock (desktop/scripts/mock-llm.mjs) behind the app's own /llm proxy: `PLANNER_LLM_UPSTREAM`
// and `PLANNER_EVAL=1` reach the server only with the test hooks (ruling R1). The app holds a
// fake key, saved through 設定 like the smoke spec; the real key is never involved. Approval
// dialogs are answered through the test hook (ruling R12). Turns run over dsh's web RPC with
// the URL the test hook reports; the view's DOM is read through the main process.

const FAKE_KEY = "sk-agent-spec-0123456789abcdef";
const SEED = JSON.parse(
  readFileSync(path.resolve("eval/agent/seed.json"), "utf8"),
) as { now: string; items: Array<{ id: string; title: string }> };
/** A seeded item the scripted propose_changes plans a block for. */
const ITEM = SEED.items.find((i) => i.id === "itm_jp_quiz")!;
/**
 * The item 交給 AI 代理 is pressed on. Seed ids (itm_…) are not ULIDs, which /agent?item= refuses,
 * so this one is created the way the agent creates items: a draft the student confirms.
 */
const PREFILL_TITLE = "代理測試：期末報告大綱";
const FIRST_BOOT_MS = 180_000;
const TURN_TIMEOUT_MS = 120_000;
/**
 * The preview banner polls every 5 s (src/components/planner/preview-banner.tsx). The limit
 * allows that interval plus 3 s for the fetch and the refresh's render on a loaded machine
 * (measured 4.95-5.5 s in all); a missed poll (10 s) or polling that stopped still fails.
 */
const BANNER_POLL_MS = 5_000;
const BANNER_LIMIT_MS = BANNER_POLL_MS + 3_000;

type AgentStatus = {
  state: "idle" | "starting" | "ready" | "failed";
  elapsedS?: number;
  settingsWritable: boolean;
  url: string | null;
} | null;

type Mock = {
  url: string;
  requests: Array<{
    path: string;
    authorization?: string;
    apiKey?: string | string[];
    body: unknown;
  }>;
  stop(): Promise<void>;
};

let root: string;
let testExe: string;
let userData: string;
let documents: string;
let workspace: string;
let llm: Mock;
const output: string[] = [];
const footprint: Record<string, unknown> = {};

function launch(): Promise<ElectronApplication> {
  return launchApp(
    testExe,
    launchEnv({
      PLANNER_USER_DATA: userData,
      PLANNER_DOCUMENTS: documents,
      PLANNER_LLM_UPSTREAM: llm.url,
      PLANNER_FAKE_NOW: SEED.now,
      PLANNER_EVAL: "1",
    }),
    output,
  );
}

/** Minimizes the planner window (the window may also first show minimized when launched). */
const minimizeWindow = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]!.minimize();
  });

/** Restores and shows the planner window, as a student does before looking at the tab. */
async function showWindow(app: ElectronApplication): Promise<void> {
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]!;
        if (win.isMinimized()) win.restore();
        if (!win.isVisible()) win.show();
        return !win.isMinimized() && (win.getContentSize()[0] ?? 0) > 0;
      }),
    )
    .toBe(true);
}

const agentStatus = (app: ElectronApplication): Promise<AgentStatus> =>
  app.evaluate(() =>
    (
      globalThis as {
        __plannerAgentTest?: { status(): Promise<AgentStatus> };
      }
    ).__plannerAgentTest!.status(),
  );

async function waitReady(
  app: ElectronApplication,
  timeout: number,
): Promise<NonNullable<AgentStatus> & { url: string }> {
  let last: AgentStatus = null;
  await expect
    .poll(
      async () => {
        last = await agentStatus(app);
        return last?.state;
      },
      { timeout, intervals: [250] },
    )
    .toBe("ready");
  return last! as NonNullable<AgentStatus> & { url: string };
}

type Seen = { kind: string; toolName: string; protected: boolean };

/** Queues answers for the next approval dialogs; returns the requests seen so far. */
const queueAnswers = (app: ElectronApplication, answers: string[]) =>
  app.evaluate((_e, list) => {
    const hook = (
      globalThis as {
        __plannerAgentTest?: { approvals: { answers: string[] } };
      }
    ).__plannerAgentTest!.approvals;
    hook.answers.push(...list);
  }, answers);

const approvals = (app: ElectronApplication) =>
  app.evaluate(() => {
    const hook = (
      globalThis as {
        __plannerAgentTest?: {
          approvals: { answers: string[]; seen: Seen[]; hostToken: string };
        };
      }
    ).__plannerAgentTest!.approvals;
    return {
      answers: [...hook.answers],
      seen: [...hook.seen],
      hostToken: hook.hostToken,
    };
  });

const clearAnswers = (app: ElectronApplication) =>
  app.evaluate(() => {
    (
      globalThis as {
        __plannerAgentTest?: { approvals: { answers: string[] } };
      }
    ).__plannerAgentTest!.approvals.answers.length = 0;
  });

/** Runs a script in dsh's view (the WebContentsView on the dsh origin) and returns its value. */
function inView<T>(
  app: ElectronApplication,
  origin: string,
  script: string,
): Promise<T> {
  return app.evaluate(
    async ({ webContents }, arg) => {
      const originOf = (u: string) =>
        URL.canParse(u) ? new URL(u).origin : "";
      const view = webContents
        .getAllWebContents()
        .find((w) => !w.isDestroyed() && originOf(w.getURL()) === arg.origin);
      if (!view) {
        const seen = webContents.getAllWebContents().map((w) => {
          const u = w.getURL();
          return u.startsWith("http")
            ? new URL(u).origin + new URL(u).pathname
            : u;
        });
        throw new Error(
          `No dsh view on ${arg.origin}; have ${seen.join(", ")}`,
        );
      }
      return view.executeJavaScript(arg.script) as Promise<T>;
    },
    { origin, script },
  );
}

const textOf = (content: unknown) =>
  (Array.isArray(content) ? content : [])
    .filter((b: { type?: string }) => b.type === "text")
    .map((b: { text?: string }) => b.text ?? "")
    .join("\n");

const TOOL = (name: string, args: unknown) =>
  `TOOL ${name} ${JSON.stringify(args)}`;

/** One scripted turn in a fresh session whose cwd is the workspace (as the contract does). */
async function turn(rpc: DshRpc, label: string, lines: string[]) {
  const { sessionId } = (await rpc("session/create", {
    args: { request: { cwd: workspace } },
  })) as { sessionId: string };
  await rpc("session/prompt", {
    args: {
      request: {
        requestId: randomUUID(),
        sessionId,
        mode: "queue",
        content: [
          {
            type: "text",
            text: [`Agent spec: ${label}.`, ...lines].join("\n"),
          },
        ],
        clientTimeZone: "Asia/Taipei",
      },
    },
  });
  type Wait = { reason: string; state?: { pendingInput?: unknown[] } };
  let wait: Wait;
  const end = Date.now() + TURN_TIMEOUT_MS;
  do {
    wait = (await rpc("session/wait", {
      args: { request: { sessionId, timeoutMs: 5000 } },
    })) as Wait;
  } while (wait.reason === "timeout" && Date.now() < end);
  const page = (await rpc("session/events", {
    args: {
      request: { address: { kind: "session", sessionId }, maxMessages: 500 },
    },
  })) as {
    records: Array<{
      event?: {
        type: string;
        data: { message?: { isError?: boolean; content?: unknown } };
      };
    }>;
  };
  const events = page.records.map((r) => r.event).filter((e) => !!e);
  return {
    idle: wait.reason === "idle" && !(wait.state?.pendingInput ?? []).length,
    results: events
      .filter((e) => e.type === "tool/result")
      .map((e) => ({
        isError: e.data.message?.isError === true,
        text: textOf(e.data.message?.content),
      })),
  };
}

function sumWorkingSet(tree: ProcessInfo[]): number {
  return tree.reduce((n, p) => n + p.workingSet, 0);
}

/** Lists the app tree, quits, and asserts no process of it survives (killing any that do). */
async function quitAndCheck(app: ElectronApplication, server: number) {
  const tree = processTree(app.process().pid!);
  const names = tree.map((p) => p.name.toLowerCase());
  expect(
    tree.some((p) => p.pid === server),
    "server in the app tree",
  ).toBe(true);
  expect(names, "dsh's node.exe in the app tree").toContain("node.exe");
  await app.close();
  let left: ProcessInfo[] = tree;
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    left = survivors(tree);
    if (left.length === 0) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (left.length > 0) killStarted(left.map((p) => p.pid));
  expect(
    left.map((p) => `${p.name} ${p.pid}`),
    "processes of the app tree that survived the quit",
  ).toEqual([]);
  return {
    processes: tree.length,
    names: [...new Set(names)].sort(),
  };
}

test.beforeAll(async () => {
  if (!existsSync(shippedExe)) {
    throw new Error(
      `${shippedExe} is missing. Run \`pnpm desktop:package\` first.`,
    );
  }
  // A short CJK path: the staged dsh's deepest file must stay under MAX_PATH (Task 1 budget).
  ({ root, testExe } = prepareTestCopy(
    "planner-agent-",
    path.join("中文", "app"),
  ));
  userData = path.join(root, "使用者", "userData");
  documents = path.join(root, "使用者", "Documents");
  mkdirSync(userData, { recursive: true });
  mkdirSync(documents, { recursive: true });
  // The frozen G0 calendar (eval/agent/seed.json) through the app's own migrations; the app
  // runs with its "now" (PLANNER_FAKE_NOW).
  execFileSync(
    process.execPath,
    ["eval/agent/load-seed.mjs", path.join(userData, "planner.db")],
    { stdio: "pipe" },
  );
  const { startMockLlm } =
    (await import("../desktop/scripts/mock-llm.mjs")) as {
      startMockLlm: () => Promise<Mock>;
    };
  llm = await startMockLlm();
});

test.afterAll(async () => {
  await llm?.stop();
  console.log(`[footprint] ${JSON.stringify(footprint)}`);
  // AGENT_SPEC_KEEP=1 keeps the temp folder (userData, logs, workspace) for a look.
  if (process.env.AGENT_SPEC_KEEP === "1") console.log(`kept ${root}`);
  else if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

test.describe.serial("embedded agent", () => {
  test.setTimeout(600_000);
  let app: ElectronApplication | undefined;
  let page: Page;
  let first: TestHooks;
  let second: TestHooks;
  let origin: string;
  let rpc: DshRpc;
  const hostTokens: string[] = [];

  test.afterAll(async () => {
    await app?.close();
  });

  async function closeCheckin(p: Page) {
    const checkin = p.getByRole("dialog", { name: /^明天/ });
    await p.addLocatorHandler(checkin, async () => {
      await checkin.getByRole("button", { name: "知道了" }).click();
    });
  }

  const inbox = () => page.getByRole("region", { name: "待安排" });

  test("the notice gates the agent; after it the agent is ready in zh-TW, and 交給 AI 代理 pressed during startup leaves one unsent draft", async () => {
    app = await launch();
    first = await hooks(app);
    page = await app.firstWindow();
    await closeCheckin(page);
    await expect(page.getByTestId("day-column")).toHaveCount(7);

    await page.goto(`http://127.0.0.1:${first.port}/settings`);
    await page.getByLabel("DeepSeek API 金鑰").fill(FAKE_KEY);
    await page.getByRole("button", { name: "儲存", exact: true }).click();
    await expect(page.getByText("已設定", { exact: true })).toBeVisible();

    const created = await fetch(`http://127.0.0.1:${first.port}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${first.mcpToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "create_item_draft",
          arguments: { kind: "assignment", title: PREFILL_TITLE },
        },
      }),
    });
    expect(created.status).toBe(200);
    await page.goto(`http://127.0.0.1:${first.port}/`);
    await page
      .getByRole("region", { name: "丟給 AI" })
      .getByRole("button", { name: "加入待安排" })
      .click();
    await expect(inbox().getByText(PREFILL_TITLE)).toBeVisible();

    // 1. Notice: shown, and dsh does not start before it is acknowledged.
    await page.getByRole("link", { name: "AI 代理", exact: true }).click();
    await expect(page.getByText("開啟 AI 代理之前")).toBeVisible();
    expect(await agentStatus(app)).toBeNull();
    const ackAt = Date.now();
    await page.getByRole("button", { name: "我了解，開啟 AI 代理" }).click();
    await expect
      .poll(async () => (await agentStatus(app!))?.state)
      .toBe("starting");

    // 3. Prefill: back to the planner while dsh starts, and 交給 AI 代理 on the new item.
    await page.getByRole("link", { name: "回到日曆" }).click();
    const row = inbox()
      .getByRole("listitem")
      .filter({ hasText: PREFILL_TITLE })
      .first();
    const doWithAi = row.getByRole("link", { name: "交給 AI 代理" });
    await expect(doWithAi).toBeVisible();
    const atPress = await agentStatus(app);
    expect(atPress?.state, "交給 AI 代理 pressed during startup").toBe(
      "starting",
    );
    // Minimized while the tab opens, the window's content size is 0×0: the view must be
    // placed again from the slot's rect once the window is restored.
    await minimizeWindow(app);
    await doWithAi.click();
    await expect(
      page.getByRole("heading", { name: "AI 代理", exact: true }),
    ).toBeVisible();

    const ready = await waitReady(app, FIRST_BOOT_MS);
    await showWindow(app);
    footprint.firstBootMs = Date.now() - ackAt;
    expect(ready.settingsWritable).toBe(true);
    origin = new URL(ready.url).origin;

    // Every composer's text, innermost editors only (a contenteditable can nest).
    const draftScript = `(() => {
      const all = [...document.querySelectorAll("textarea,[contenteditable]:not([contenteditable=false])")];
      return all
        .filter((e) => !all.some((o) => o !== e && e.contains(o)))
        .map((e) => String(e.value ?? e.innerText ?? ""));
    })()`;
    const drafts = async () => {
      const values = await inView<string[]>(app!, origin, draftScript);
      const hits = values.filter((v) => v.includes(PREFILL_TITLE));
      return {
        hits: hits.length,
        occurrences: hits.reduce(
          (n, v) => n + v.split(PREFILL_TITLE).length - 1,
          0,
        ),
      };
    };
    await expect
      .poll(() => drafts().catch((error: unknown) => String(error)), {
        timeout: 45_000,
      })
      .toEqual({ hits: 1, occurrences: 1 });
    // Still exactly one a little later, and never sent: no model call carries the title.
    await new Promise((r) => setTimeout(r, 3000));
    expect(await drafts()).toEqual({ hits: 1, occurrences: 1 });
    expect(
      llm.requests.filter((r) =>
        JSON.stringify(r.body).includes(PREFILL_TITLE),
      ),
    ).toHaveLength(0);

    // 1. zh-TW, 新對話 in the sidebar, and no "DSH" on screen (view, planner window, title).
    // The sidebar's session list renders a moment after the composer.
    const viewText = () =>
      inView<{ lang: string; text: string }>(
        app!,
        origin,
        "({ lang: document.documentElement.lang, text: document.body.innerText })",
      );
    const shot = await app.evaluate(async ({ webContents }, o) => {
      const view = webContents
        .getAllWebContents()
        .find(
          (w) => URL.canParse(w.getURL()) && new URL(w.getURL()).origin === o,
        );
      const image = await view!.capturePage();
      return image.toPNG().toString("base64");
    }, origin);
    await test.info().attach("dsh view", {
      body: Buffer.from(shot, "base64"),
      contentType: "image/png",
    });
    await expect
      .poll(async () => (await viewText()).text, { timeout: 15_000 })
      .toContain("新對話");
    const seen = await viewText();
    // The view sits over the tab's slot with a real viewport.
    const size = await inView<{ w: number; h: number }>(
      app,
      origin,
      "({ w: innerWidth, h: innerHeight })",
    );
    expect(size.w).toBeGreaterThan(600);
    expect(size.h).toBeGreaterThan(400);
    expect(seen.lang).toBe("zh-TW");
    expect(seen.text).toContain("新對話");
    expect(seen.text).not.toMatch(/DSH/i);
    expect(await page.locator("body").innerText()).not.toMatch(/DSH/i);
    expect(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.getTitle(),
      ),
    ).toBe("AI日曆");

    // The tab dropped ?item= once the prompt was queued: a reload does not send it again.
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
      "/agent",
    );
    rpc = await connectDsh(ready.url);
  });

  test("pwsh asks through our dialog: rejected refuses it, allowed-once runs it; a workspace write asks nothing", async () => {
    workspace = realpathSync.native(path.join(documents, "AI日曆工作區"));
    // A spare "rejected" behind each answer: an unexpected extra ask is refused, never left to
    // a real dialog nobody clicks. The spare must still be there after the turn.
    await queueAnswers(app!, ["rejected", "rejected"]);
    const rejected = await turn(rpc, "pwsh rejected", [
      TOOL("pwsh", {
        description: "Write a marker file",
        command: "Set-Content -Path rejected.txt -Value x",
      }),
    ]);
    let hook = await approvals(app!);
    expect(rejected.idle).toBe(true);
    expect(hook.seen).toEqual([
      { kind: "ask-no-session", toolName: "pwsh", protected: false },
    ]);
    expect(hook.answers).toEqual(["rejected"]);
    expect(rejected.results[0]?.isError).toBe(true);
    expect(existsSync(path.join(workspace, "rejected.txt"))).toBe(false);

    await clearAnswers(app!);
    await queueAnswers(app!, ["allowed-once", "rejected"]);
    const allowed = await turn(rpc, "pwsh allowed", [
      TOOL("pwsh", {
        description: "Write a marker file",
        command: "Set-Content -Path allowed.txt -Value x",
      }),
    ]);
    hook = await approvals(app!);
    expect(allowed.idle).toBe(true);
    expect(hook.seen).toHaveLength(2);
    expect(hook.seen[1]).toEqual({
      kind: "ask-no-session",
      toolName: "pwsh",
      protected: false,
    });
    expect(hook.answers).toEqual(["rejected"]);
    expect(allowed.results[0]?.isError).toBe(false);
    expect(existsSync(path.join(workspace, "allowed.txt"))).toBe(true);

    await clearAnswers(app!);
    await queueAnswers(app!, ["rejected"]);
    const write = await turn(rpc, "write inside", [
      TOOL("write", { file_path: "notes/agent-spec.md", content: "# 筆記\n" }),
    ]);
    hook = await approvals(app!);
    expect(write.idle).toBe(true);
    expect(hook.seen, "no dialog for a workspace write").toHaveLength(2);
    expect(existsSync(path.join(workspace, "notes", "agent-spec.md"))).toBe(
      true,
    );
    await clearAnswers(app!);
    hostTokens.push(hook.hostToken);
  });

  test("a scripted propose_changes shows the planner's banner within one poll", async () => {
    await page.getByRole("link", { name: "回到日曆" }).click();
    await expect(page.getByTestId("day-column")).toHaveCount(7);
    const banner = page.getByText("AI 代理提出了 1 項日曆變更");
    await expect(banner).toHaveCount(0);
    const proposed = await turn(rpc, "propose", [
      TOOL("mcp__planner__propose_changes", {
        summary: "安排日語小考複習",
        changes: [
          {
            op: "add",
            itemId: ITEM.id,
            start: "2026-11-13T10:00:00+08:00",
            end: "2026-11-13T11:00:00+08:00",
          },
        ],
      }),
    ]);
    const doneAt = Date.now();
    expect(proposed.idle).toBe(true);
    expect(proposed.results[0]?.isError, proposed.results[0]?.text).toBe(false);
    await expect(banner).toBeVisible({ timeout: BANNER_LIMIT_MS });
    footprint.bannerAfterTurnMs = Date.now() - doneAt;

    footprint.ramAfterTurnsMB = Math.round(
      sumWorkingSet(processTree(app!.process().pid!)) / 2 ** 20,
    );
  });

  test("the dsh view: a download writes nothing without a click, a cross-origin frame is blocked", async () => {
    // The app sets no will-download handler on dsh's session, so Electron's default asks with
    // a save dialog. The probe sees the item before that dialog would show: no save path is
    // chosen. It then cancels the download, so no native dialog blocks the run (the dialog
    // itself is a manual check).
    const listeners = await app!.evaluate(({ session }) => {
      const dsh = session.fromPartition("persist:dsh");
      const before = dsh.listenerCount("will-download");
      const probe: unknown[] = [];
      (globalThis as { __probe?: unknown[] }).__probe = probe;
      dsh.once("will-download", (event, item) => {
        probe.push({ savePath: item.getSavePath(), name: item.getFilename() });
        event.preventDefault();
      });
      return before;
    });
    expect(listeners, "the app's own will-download handlers").toBe(0);
    await inView(
      app!,
      origin,
      `(() => { const a = document.createElement("a"); a.href = "data:text/plain,agent-spec"; a.download = "agent-spec.txt"; document.body.appendChild(a); a.click(); a.remove(); return true; })()`,
    );
    await expect
      .poll(() =>
        app!.evaluate(
          () => (globalThis as { __probe?: unknown[] }).__probe ?? [],
        ),
      )
      .toEqual([{ savePath: "", name: "agent-spec.txt" }]);

    // A frame to another origin (a local server this spec runs) never loads.
    let hits = 0;
    const target = http.createServer((_req, res) => {
      hits += 1;
      res.end("frame");
    });
    await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
    const frameUrl = `http://127.0.0.1:${(target.address() as AddressInfo).port}/frame`;
    try {
      await inView(
        app!,
        origin,
        `(() => { const f = document.createElement("iframe"); f.id = "agent-spec-frame"; f.src = ${JSON.stringify(frameUrl)}; document.body.appendChild(f); return true; })()`,
      );
      await new Promise((r) => setTimeout(r, 3000));
      const frames = await app!.evaluate(({ webContents }, o) => {
        const view = webContents
          .getAllWebContents()
          .find(
            (w) => URL.canParse(w.getURL()) && new URL(w.getURL()).origin === o,
          );
        return view?.mainFrame.framesInSubtree.map((f) => f.url) ?? [];
      }, origin);
      expect(hits, "requests that reached the cross-origin server").toBe(0);
      expect(frames.filter((u) => u.startsWith(frameUrl))).toEqual([]);
      await inView(
        app!,
        origin,
        `document.getElementById("agent-spec-frame")?.remove(), true`,
      );
    } finally {
      await new Promise<void>((r) => target.close(() => r()));
    }
  });

  test("after quit no Electron, server, dsh or shell process survives", async () => {
    footprint.firstRun = await quitAndCheck(app!, first.serverPid);
    app = undefined;
  });

  test("a warm open reaches ready, and its quit leaves nothing behind", async () => {
    app = await launch();
    second = await hooks(app);
    page = await app.firstWindow();
    await closeCheckin(page);
    await expect(page.getByTestId("day-column")).toHaveCount(7);
    const openAt = Date.now();
    await page.getByRole("link", { name: "AI 代理", exact: true }).click();
    // Acknowledged before: no notice, dsh starts at once.
    await waitReady(app, 60_000);
    footprint.warmBootMs = Date.now() - openAt;
    hostTokens.push((await approvals(app)).hostToken);
    footprint.secondRun = await quitAndCheck(app, second.serverPid);
    app = undefined;
  });

  test("the model saw only the fake key; no key or token reached userData, the dsh home or the output", () => {
    const calls = llm.requests.filter((r) => r.path.includes("/messages"));
    expect(calls.length).toBeGreaterThan(0);
    const auth = (r: Mock["requests"][number]) =>
      `${r.authorization ?? ""} ${String(r.apiKey ?? "")}`;
    expect(calls.filter((r) => !auth(r).includes(FAKE_KEY))).toHaveLength(0);
    for (const h of [first, second])
      expect(calls.filter((r) => auth(r).includes(h.proxyToken))).toHaveLength(
        0,
      );

    const dshHome = path.join(userData, "dsh-home");
    expect(filesUnder(dshHome).length, "files in the dsh home").toBeGreaterThan(
      0,
    );
    const log = readFileSync(path.join(userData, "logs", "main.log"), "utf8");
    expect(log).toContain("[dsh] ");
    footprint.readyLog = [...log.matchAll(/dsh ready in [^\n]+/g)].map(
      (m) => m[0],
    );

    const secrets: Record<string, string> = { key: FAKE_KEY };
    for (const [n, h] of [first, second].entries()) {
      secrets[`launch token ${n}`] = h.token;
      secrets[`MCP token ${n}`] = h.mcpToken;
      secrets[`proxy token ${n}`] = h.proxyToken;
      secrets[`approval-host token ${n}`] = hostTokens[n]!;
    }
    expect(Object.values(secrets).every((s) => s.length >= 20)).toBe(true);
    expect(findSecrets(userData, secrets, output.join(""))).toEqual([]);
    expect(findSecrets(workspace, secrets, "")).toEqual([]);
  });
});
