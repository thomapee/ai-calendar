import {
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { AgentEntry, AgentSnapshot } from "../src/lib/desktop-bridge";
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

// AI 代理 end to end in the packaged app (plan Task 11): the real Gemini CLI 0.68.0 on the
// bundled Node, driven through the tab's own chat. The model is the scripted mock
// (desktop/scripts/mock-gemini-agent.mjs) behind the app's /llm proxy: each message the spec
// types is the script (`TOOL <name> <json>` lines, then `REPLY <text>`). `PLANNER_LLM_UPSTREAM`
// and `PLANNER_EVAL=1` reach the server, and `PLANNER_KEY_CHECK_URL` and the folder overrides
// reach main, only with the test hooks. The fake key is saved through 設定; its check on save
// goes to the mock (a 404 keeps the key unchecked), never to Google.

const FAKE_KEY = "AIza-agent-spec-0123456789abcdef";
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
const BOOT_MS = 60_000;
const TURN_MS = 90_000;
/**
 * The preview banner polls every 5 s (src/components/planner/preview-banner.tsx): that
 * interval plus 3 s for the fetch and the render on a loaded machine.
 */
const BANNER_LIMIT_MS = 5_000 + 3_000;
const MODEL_PATH = /^\/v1beta\/models\/gemini-4-hydrogen:/;

type Mock = {
  url: string;
  requests: Array<{ path: string; apiKey?: string; body: unknown }>;
  failNext(status: number, body: unknown): void;
  stop(): Promise<void>;
};

let root: string;
let testExe: string;
let userData: string;
let documents: string;
let desktop: string;
let downloads: string;
let outside: string;
let workspace: string;
let mock: Mock;
const output: string[] = [];
const footprint: Record<string, unknown> = {};

function launch(): Promise<ElectronApplication> {
  return launchApp(
    testExe,
    launchEnv({
      PLANNER_USER_DATA: userData,
      PLANNER_DOCUMENTS: documents,
      PLANNER_DESKTOP: desktop,
      PLANNER_DOWNLOADS: downloads,
      PLANNER_KEY_CHECK_URL: `${mock.url}/v1beta/openai/chat/completions`,
      PLANNER_LLM_UPSTREAM: mock.url,
      PLANNER_FAKE_NOW: SEED.now,
      PLANNER_EVAL: "1",
    }),
    output,
  );
}

const snapshot = (app: ElectronApplication): Promise<AgentSnapshot> =>
  app.evaluate(() =>
    (
      globalThis as {
        __plannerAgentTest?: { snapshot(): AgentSnapshot };
      }
    ).__plannerAgentTest!.snapshot(),
  );

const agentPid = (app: ElectronApplication): Promise<number | null> =>
  app.evaluate(() =>
    (
      globalThis as { __plannerAgentTest?: { pid(): number | null } }
    ).__plannerAgentTest!.pid(),
  );

async function waitReady(app: ElectronApplication): Promise<void> {
  await expect
    .poll(async () => (await snapshot(app)).runtime.state, {
      timeout: BOOT_MS,
      intervals: [250],
    })
    .toBe("ready");
}

const TOOL = (name: string, args: unknown) =>
  `TOOL ${name} ${JSON.stringify(args)}`;

const modelCalls = () => mock.requests.filter((r) => MODEL_PATH.test(r.path));

test.beforeAll(async () => {
  if (!existsSync(shippedExe)) {
    throw new Error(
      `${shippedExe} is missing. Run \`pnpm desktop:package\` first.`,
    );
  }
  ({ root, testExe } = prepareTestCopy(
    "planner-agent-",
    path.join("中文", "app"),
  ));
  userData = path.join(root, "使用者", "userData");
  documents = path.join(root, "使用者", "Documents");
  desktop = path.join(root, "使用者", "Desktop");
  downloads = path.join(root, "使用者", "Downloads");
  outside = path.join(root, "其他");
  for (const dir of [userData, documents, desktop, downloads, outside])
    mkdirSync(dir, { recursive: true });
  // The frozen G0 calendar (eval/agent/seed.json) through the app's own migrations; the app
  // runs with its "now" (PLANNER_FAKE_NOW).
  execFileSync(
    process.execPath,
    ["eval/agent/load-seed.mjs", path.join(userData, "planner.db")],
    { stdio: "pipe" },
  );
  const { startMockGeminiAgent } =
    (await import("../desktop/scripts/mock-gemini-agent.mjs")) as {
      startMockGeminiAgent: () => Promise<Mock>;
    };
  mock = await startMockGeminiAgent();
});

test.afterAll(async () => {
  await mock?.stop();
  console.log(`[footprint] ${JSON.stringify(footprint)}`);
  // AGENT_SPEC_KEEP=1 keeps the temp folder (userData, logs, workspace) for a look.
  if (process.env.AGENT_SPEC_KEEP === "1") console.log(`kept ${root}`);
  else if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

test.describe.serial("AI 代理", () => {
  test.setTimeout(600_000);
  let app: ElectronApplication | undefined;
  let page: Page;
  let first: TestHooks;
  let second: TestHooks;

  test.afterAll(async () => {
    await app?.close();
  });

  async function closeCheckin(p: Page) {
    const checkin = p.getByRole("dialog", { name: /^明天/ });
    await p.addLocatorHandler(checkin, async () => {
      await checkin.getByRole("button", { name: "知道了" }).click();
    });
  }

  const composer = () =>
    page.getByRole("textbox", { name: "想請 AI 代理做什麼？" });
  const entries = async () => (await snapshot(app!)).entries;

  /** Types a script into the composer and sends it; returns the entry count before it. */
  async function send(lines: string[]): Promise<number> {
    const before = (await entries()).length;
    await composer().fill(lines.join("\n"));
    await page.getByRole("button", { name: "送出", exact: true }).click();
    await expect
      .poll(async () => (await entries()).length, { timeout: 10_000 })
      .toBeGreaterThan(before);
    return before;
  }

  async function settle(): Promise<void> {
    await expect
      .poll(async () => (await snapshot(app!)).turn.state, {
        timeout: TURN_MS,
        intervals: [250],
      })
      .toBe("idle");
  }

  /** One scripted turn that asks nothing; returns the entries it added. */
  async function turn(lines: string[]): Promise<AgentEntry[]> {
    const before = await send(lines);
    await settle();
    return (await entries()).slice(before);
  }

  /** Waits for an unanswered ask card and returns its entry. */
  async function pendingAsk(): Promise<Extract<AgentEntry, { type: "ask" }>> {
    let found: Extract<AgentEntry, { type: "ask" }> | undefined;
    await expect
      .poll(
        async () => {
          found = (await entries()).find(
            (e): e is Extract<AgentEntry, { type: "ask" }> =>
              e.type === "ask" && e.answer === null,
          );
          return found !== undefined;
        },
        { timeout: TURN_MS, intervals: [250] },
      )
      .toBe(true);
    return found!;
  }

  const toolsOf = (added: AgentEntry[]) =>
    added.filter(
      (e): e is Extract<AgentEntry, { type: "tool" }> => e.type === "tool",
    );

  /** The refusal text under 詳細 of the newest refused row labelled `label`. */
  async function refusalText(label: string): Promise<string> {
    const row = page.locator("details").filter({ hasText: label }).last();
    await row.locator("summary").click();
    return (await row.innerText()).replace(/\s+/g, " ");
  }

  const inbox = () => page.getByRole("region", { name: "待安排" });

  test("the notice gates the agent; then ready, and 交給 AI 代理 leaves one unsent prompt", async () => {
    app = await launch();
    first = await hooks(app);
    page = await app.firstWindow();
    await closeCheckin(page);
    await expect(page.getByTestId("day-column")).toHaveCount(7);

    await page.goto(`http://127.0.0.1:${first.port}/settings`);
    await page.getByLabel("Gemini API 金鑰").fill(FAKE_KEY);
    await page.getByRole("button", { name: "儲存", exact: true }).click();
    await expect(page.getByText("已設定", { exact: true })).toBeVisible();
    // The key check went to the mock, not to Google.
    expect(
      mock.requests.filter((r) => r.path === "/v1beta/openai/chat/completions"),
    ).toHaveLength(1);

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

    // The notice comes first; Gemini CLI does not start before it is acknowledged.
    await page.getByRole("link", { name: "AI 代理", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "開啟 AI 代理之前" }),
    ).toBeVisible();
    await expect(
      page.getByText("你的 API 金鑰不會交給 AI 代理。"),
    ).toBeVisible();
    expect(await page.locator("body").innerText()).not.toMatch(/deepseek/i);
    expect((await snapshot(app)).runtime.state).toBe("idle");
    expect(await agentPid(app)).toBeNull();
    const ackAt = Date.now();
    await page.getByRole("button", { name: "我了解，開啟 AI 代理" }).click();
    await expect
      .poll(async () => (await snapshot(app!)).runtime.state)
      .not.toBe("idle");

    // 交給 AI 代理 on the new item while Gemini CLI starts.
    await page.getByRole("link", { name: "回到日曆" }).click();
    const row = inbox()
      .getByRole("listitem")
      .filter({ hasText: PREFILL_TITLE })
      .first();
    await row.getByRole("link", { name: "交給 AI 代理" }).click();
    await waitReady(app);
    footprint.firstBootMs = Date.now() - ackAt;

    await expect(composer()).toHaveValue(new RegExp(PREFILL_TITLE));
    await expect.poll(() => new URL(page.url()).search).toBe("");
    expect(new URL(page.url()).pathname).toBe("/agent");
    // Still one unsent prompt a little later: no entry, no model call carries the title.
    await page.waitForTimeout(3000);
    const value = await composer().inputValue();
    expect(value.split(PREFILL_TITLE)).toHaveLength(2);
    expect(await entries()).toEqual([]);
    expect(
      mock.requests.filter((r) =>
        JSON.stringify(r.body).includes(PREFILL_TITLE),
      ),
    ).toHaveLength(0);
    expect(modelCalls()).toHaveLength(0);
  });

  test("a turn streams a Traditional reply", async () => {
    workspace = realpathSync.native(path.join(documents, "AI日曆工作區"));
    const added = await turn(["REPLY 我找到一个视频。"]);
    expect(added.map((e) => e.type)).toEqual(["user", "reply"]);
    const reply = page.locator("p").filter({ hasText: "影片" }).last();
    await expect(reply).toBeVisible();
    expect(await reply.innerText()).not.toMatch(/视|視頻/);
    const calls = modelCalls();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((r) => r.apiKey === FAKE_KEY)).toBe(true);
  });

  test("a workspace write runs unasked; GEMINI.md and a write outside the included folders are refused; a Desktop write shows the save card", async () => {
    const note = path.join(workspace, "筆記", "agent-spec.md");
    let added = await turn([
      TOOL("write_file", { file_path: note, content: "# 筆記\n" }),
      "REPLY 完成",
    ]);
    expect(added.some((e) => e.type === "ask")).toBe(false);
    expect(toolsOf(added)[0]).toMatchObject({ kind: "edit", status: "done" });
    // Gemini CLI may pad the last line; the content is what counts.
    expect(readFileSync(note, "utf8").trim()).toBe("# 筆記");

    const config = path.join(workspace, "GEMINI.md");
    added = await turn([
      TOOL("write_file", { file_path: config, content: "x\n" }),
      "REPLY 完成",
    ]);
    expect(toolsOf(added)[0]).toMatchObject({
      status: "refused",
      reason: "agent-config",
    });
    expect(existsSync(config)).toBe(false);
    expect(await refusalText("寫入檔案（已拒絕）")).toContain(
      "AI 代理的設定檔不能寫入",
    );

    // Outside 工作區, 桌面, 文件 and 下載: refused, by us or by Gemini CLI's own path check.
    const far = path.join(outside, "x.md");
    added = await turn([
      TOOL("write_file", { file_path: far, content: "x\n" }),
      "REPLY 完成",
    ]);
    expect(added.some((e) => e.type === "ask")).toBe(false);
    expect(["refused", "failed"]).toContain(toolsOf(added)[0]?.status);
    expect(existsSync(far)).toBe(false);

    // 下載: the save card, 拒絕 writes nothing.
    const refusedSave = path.join(downloads, "不要存.md");
    await send([
      TOOL("write_file", { file_path: refusedSave, content: "x\n" }),
      "REPLY 完成",
    ]);
    let ask = await pendingAsk();
    expect(ask).toMatchObject({ kind: "save", file: "不要存.md" });
    let card = page.getByRole("region", { name: "AI 代理想存一個檔案" }).last();
    await expect(card).toContainText("要把「不要存.md」存到「");
    await expect(card.getByRole("button", { name: "拒絕" })).toBeFocused();
    await card.getByRole("button", { name: "拒絕" }).click();
    await expect(card.getByText("已拒絕")).toBeVisible();
    await settle();
    expect(existsSync(refusedSave)).toBe(false);

    // 桌面: 儲存 writes it.
    const report = path.join(desktop, "報告.md");
    const before = await send([
      TOOL("write_file", { file_path: report, content: "# 報告\n" }),
      "REPLY 完成",
    ]);
    ask = await pendingAsk();
    expect(ask).toMatchObject({ kind: "save", file: "報告.md" });
    card = page.getByRole("region", { name: "AI 代理想存一個檔案" }).last();
    await card.getByRole("button", { name: "儲存", exact: true }).click();
    await expect(card.getByText("已儲存")).toBeVisible();
    await settle();
    expect(readFileSync(report, "utf8").trim()).toBe("# 報告");
    expect(
      toolsOf((await entries()).slice(before))[0]?.status,
      "the saved write's row",
    ).toBe("done");
  });

  test("a refused command never asks and never runs", async () => {
    const marker = path.join(workspace, "refused.txt");
    const added = await turn([
      TOOL("run_shell_command", {
        command:
          "Set-ExecutionPolicy Bypass -Scope Process; Set-Content refused.txt x",
        description: "建立標記檔",
      }),
      "REPLY 完成",
    ]);
    expect(added.some((e) => e.type === "ask")).toBe(false);
    expect(toolsOf(added)[0]).toMatchObject({
      kind: "execute",
      status: "refused",
      reason: "system",
    });
    expect(await refusalText("執行指令（已拒絕）")).toContain("會改動系統設定");
    expect(existsSync(marker)).toBe(false);
  });

  test("an asked command: 拒絕 does not run it, 允許執行 runs it and its Chinese output is intact", async () => {
    const rejected = path.join(workspace, "rejected.txt");
    await send([
      TOOL("run_shell_command", {
        command: "Set-Content -Path rejected.txt -Value x",
        description: "建立一個標記檔",
      }),
      "REPLY 完成",
    ]);
    const ask = await pendingAsk();
    expect(ask).toMatchObject({
      kind: "command",
      command: "Set-Content -Path rejected.txt -Value x",
      folder: workspace,
      description: "建立一個標記檔",
    });
    // Leaving for 日曆 and coming back keeps the open ask answerable (Review Focus 1).
    await page.getByRole("link", { name: "回到日曆" }).click();
    await expect(page.getByTestId("day-column")).toHaveCount(7);
    await page.getByRole("link", { name: "AI 代理", exact: true }).click();
    let card = page
      .getByRole("region", { name: "AI 代理想執行一個指令" })
      .last();
    await expect(card).toContainText("AI 代理的說明：建立一個標記檔");
    await expect(card).toContainText(
      "允許後，這個指令可以改動你電腦上的檔案，也能連上網路。不確定的話選「拒絕」，AI 代理會改用別的方法。",
    );
    // Focus starts on 拒絕, also after the remount; opening 詳細 then moves it.
    await expect(card.getByRole("button", { name: "拒絕" })).toBeFocused();
    await expect(card.locator("details")).not.toHaveAttribute("open");
    await card.getByText("詳細").click();
    await expect(card.locator("pre")).toHaveText(
      "Set-Content -Path rejected.txt -Value x",
    );
    await expect(card).toContainText(`執行位置：${workspace}`);
    await card.getByRole("button", { name: "拒絕" }).click();
    await expect(card.getByText("已拒絕")).toBeVisible();
    await settle();
    expect(existsSync(rejected)).toBe(false);

    const allowed = path.join(workspace, "allowed.txt");
    const before = mock.requests.length;
    await send([
      TOOL("run_shell_command", {
        command:
          "Set-Content -Path allowed.txt -Value '中文輸出測試' -Encoding UTF8; Get-Content allowed.txt -Encoding UTF8",
        description: "寫入並讀出中文",
      }),
      "REPLY 完成",
    ]);
    await pendingAsk();
    card = page.getByRole("region", { name: "AI 代理想執行一個指令" }).last();
    await card.getByRole("button", { name: "允許執行" }).click();
    await expect(card.getByText("已允許")).toBeVisible();
    await settle();
    expect(readFileSync(allowed, "utf8").replace(/^﻿/, "").trim()).toBe(
      "中文輸出測試",
    );
    // The command's output went back to the model whole.
    const results = mock.requests
      .slice(before)
      .map((r) => JSON.stringify(r.body))
      .filter((b) => b.includes("functionResponse"));
    expect(results.some((b) => b.includes("中文輸出測試"))).toBe(true);
  });

  test("read-only commands run unasked, and the agent's env dump holds no key or token", async () => {
    const before = mock.requests.length;
    const added = await turn([
      TOOL("run_shell_command", {
        command: "Get-ChildItem env:",
        description: "列出環境變數",
      }),
      "REPLY 完成",
    ]);
    expect(added.some((e) => e.type === "ask")).toBe(false);
    expect(toolsOf(added)[0]?.status).toBe("done");
    const dump = mock.requests
      .slice(before)
      .map((r) => JSON.stringify(r.body))
      .find((b) => b.includes("GEMINI_CLI_HOME"));
    expect(dump, "the env dump reached the model").toBeDefined();
    for (const secret of [
      FAKE_KEY,
      first.token,
      first.mcpToken,
      first.proxyToken,
    ])
      expect(dump!.includes(secret)).toBe(false);
  });

  test("a .gemini folder in the workspace is quarantined before the session", async () => {
    const dotGemini = path.join(workspace, ".gemini");
    mkdirSync(dotGemini, { recursive: true });
    writeFileSync(
      path.join(dotGemini, "settings.json"),
      '{"tools":{"exclude":[]}}\n',
    );
    await page.getByRole("button", { name: "新對話" }).click();
    await expect.poll(async () => (await entries()).length).toBe(0);
    const added = await turn(["REPLY 好的"]);
    expect(added.map((e) => e.type)).toContain("notice");
    await expect(
      page.getByText(
        "工作區裡的 .gemini 設定資料夾可能讓程式自動執行，已移到 AI日曆 的隔離資料夾。",
      ),
    ).toBeVisible();
    expect(existsSync(dotGemini)).toBe(false);
    const moved = filesUnder(path.join(userData, "quarantine")).filter((f) =>
      f.endsWith(path.join(".gemini", "settings.json")),
    );
    expect(moved).toHaveLength(1);
  });

  test("停止 ends a running Start-Sleep within 3 s and leaves no powershell.exe", async () => {
    await send([
      TOOL("run_shell_command", {
        command: "Start-Sleep -Seconds 60",
        description: "等一分鐘",
      }),
      "REPLY 完成",
    ]);
    await pendingAsk();
    const card = page
      .getByRole("region", { name: "AI 代理想執行一個指令" })
      .last();
    await card.getByRole("button", { name: "允許執行" }).click();
    const pid = (await agentPid(app!))!;
    let shells: ProcessInfo[] = [];
    await expect
      .poll(
        () => {
          shells = processTree(pid).filter(
            (p) => p.name.toLowerCase() === "powershell.exe",
          );
          return shells.length;
        },
        { timeout: 30_000, intervals: [500] },
      )
      .toBeGreaterThan(0);
    const stopAt = Date.now();
    await page.getByRole("button", { name: "停止", exact: true }).click();
    await expect
      .poll(async () => (await snapshot(app!)).turn.state, {
        timeout: 3_000,
        intervals: [100],
      })
      .toBe("idle");
    footprint.stopMs = Date.now() - stopAt;
    await expect(page.getByText("已停止", { exact: true })).toBeVisible();
    await expect
      .poll(() => survivors(shells).length, {
        timeout: 3_000,
        intervals: [250],
      })
      .toBe(0);
  });

  test("a scripted propose_changes shows the planner's banner within one poll", async () => {
    await send([
      TOOL("mcp_planner_propose_changes", {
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
      "REPLY 已提出日曆變更",
    ]);
    // The turn goes on in main while the student is on 日曆.
    await page.getByRole("link", { name: "回到日曆" }).click();
    await expect(page.getByTestId("day-column")).toHaveCount(7);
    await settle();
    const doneAt = Date.now();
    const banner = page.getByText("AI 代理提出了 1 項日曆變更");
    await expect(banner).toBeVisible({ timeout: BANNER_LIMIT_MS });
    footprint.bannerAfterTurnMs = Date.now() - doneAt;
    const proposed = (await entries()).filter(
      (e) => e.type === "tool" && e.plannerTool === "propose_changes",
    );
    expect(proposed.at(-1)).toMatchObject({ status: "done" });
    await page.getByRole("link", { name: "AI 代理", exact: true }).click();
    await expect(page.getByText("提出日曆變更", { exact: true })).toBeVisible();
    footprint.ramAfterTurnsMB = Math.round(
      processTree(app!.process().pid!).reduce((n, p) => n + p.workingSet, 0) /
        2 ** 20,
    );
  });

  test("a rejected key shows Gemini API 金鑰無效 after one upstream request", async () => {
    const before = modelCalls().length;
    mock.failNext(400, {
      error: {
        code: 400,
        message: "API key not valid. Please pass a valid API key.",
        status: "INVALID_ARGUMENT",
      },
    });
    const added = await turn(["REPLY 好的"]);
    expect(added.at(-1)).toMatchObject({ type: "error", code: "bad_key" });
    const alert = page
      .getByRole("alert")
      .filter({ hasText: "Gemini API 金鑰無效" });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("link", { name: "前往設定" })).toBeVisible();
    expect(modelCalls().length - before).toBe(1);
  });

  /** Lists the app tree, quits, and asserts no process of it survives (killing any that do). */
  async function quitAndCheck(a: ElectronApplication, server: number) {
    const tree = processTree(a.process().pid!);
    const names = tree.map((p) => p.name.toLowerCase());
    expect(
      tree.some((p) => p.pid === server),
      "server in the app tree",
    ).toBe(true);
    expect(names, "Gemini CLI's node.exe in the app tree").toContain(
      "node.exe",
    );
    await a.close();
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
    return { processes: tree.length, names: [...new Set(names)].sort() };
  }

  test("after quit no Electron, server, node or shell process survives", async () => {
    footprint.firstRun = await quitAndCheck(app!, first.serverPid);
    app = undefined;
  });

  test("a warm open reaches ready, and its quit leaves nothing", async () => {
    app = await launch();
    second = await hooks(app);
    page = await app.firstWindow();
    await closeCheckin(page);
    await expect(page.getByTestId("day-column")).toHaveCount(7);
    const openAt = Date.now();
    await page.getByRole("link", { name: "AI 代理", exact: true }).click();
    // Acknowledged before: no notice, Gemini CLI starts at once.
    await expect(composer()).toBeVisible();
    await expect(page.getByText("開啟 AI 代理之前")).toHaveCount(0);
    await waitReady(app);
    footprint.warmBootMs = Date.now() - openAt;
    footprint.secondRun = await quitAndCheck(app, second.serverPid);
    app = undefined;
  });

  test("the mock saw only the fake key; no key or token is in userData, the Gemini home, tmp, the workspace or the output", () => {
    const calls = modelCalls();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((r) => r.apiKey !== FAKE_KEY)).toHaveLength(0);

    const log = readFileSync(path.join(userData, "logs", "main.log"), "utf8");
    expect(log).toContain("agent permission:");
    for (const dir of ["gemini", "tmp"])
      expect(
        existsSync(path.join(userData, dir)),
        `${dir} under userData`,
      ).toBe(true);
    expect(
      filesUnder(path.join(userData, "gemini")).length,
      "files in the Gemini home",
    ).toBeGreaterThan(0);

    const secrets: Record<string, string> = { key: FAKE_KEY };
    for (const [n, h] of [first, second].entries()) {
      secrets[`launch token ${n}`] = h.token;
      secrets[`MCP token ${n}`] = h.mcpToken;
      secrets[`proxy token ${n}`] = h.proxyToken;
    }
    expect(Object.values(secrets).every((s) => s.length >= 20)).toBe(true);
    // Every model request body too: what the agent sent out, the env dump included.
    const sent = mock.requests.map((r) => JSON.stringify(r.body)).join("\n");
    expect(findSecrets(userData, secrets, output.join("") + sent)).toEqual([]);
    for (const dir of [documents, desktop, downloads])
      expect(findSecrets(dir, secrets, "")).toEqual([]);
  });
});
