import { expect, test, type Page } from "@playwright/test";
import * as OpenCC from "opencc-js/cn2t";
import { zhConverters } from "../src/lib/zh-guard";
import { fakeAgentBridge } from "./fake-agent-bridge";

const zh = zhConverters(OpenCC);

/** Opens AI 代理 with the scripted bridge, past the privacy notice. */
async function openAgent(page: Page) {
  await page.addInitScript(fakeAgentBridge);
  await page.goto("/agent");
  const notice = page.getByRole("button", { name: "我了解，開啟 AI 代理" });
  const composer = page.getByPlaceholder("想請 AI 代理做什麼？");
  await expect(notice.or(composer)).toBeVisible();
  if (await notice.isVisible()) await notice.click();
  await expect(composer).toBeVisible();
  return composer;
}

/** Every visible string is Traditional Chinese, apart from names and the scripted command. */
async function expectAllZhHant(page: Page) {
  const text = await page.locator("body").innerText();
  const rest = text
    .replace(/Gemini API|Google AI Studio|AI日曆|AI 代理|AI/g, "")
    .replace(/python main\.py|C:\\[^\n]*/g, "");
  expect(rest).not.toMatch(/[A-Za-z]{2,}/);
  const same = (s: string) => s.replaceAll("臺", "台");
  expect(same(zh.chars(text))).toBe(same(text));
}

test("a turn streams a Traditional reply", async ({ page }) => {
  const composer = await openAgent(page);
  await composer.fill("這週有什麼事？");
  await page.getByRole("button", { name: "送出" }).click();
  await expect(page.getByText("這週有什麼事？")).toBeVisible();
  await expect(page.getByText("這週沒有事項，影片可以晚點看。")).toBeVisible();
  await expect(page.getByText(/思考中/)).toHaveCount(0);
  await expect(composer).toHaveValue("");
  await expectAllZhHant(page);
});

test("an ask card is answered", async ({ page }) => {
  const composer = await openAgent(page);
  await composer.fill("幫我跑報告的指令");
  await composer.press("Enter");
  const card = page.getByRole("region", { name: "AI 代理想執行一個指令" });
  await expect(card).toBeVisible();
  await expect(page.getByText("等你決定…")).toBeVisible();
  await expect(card.getByText("AI 代理的說明：執行報告的程式")).toBeVisible();
  await expect(card.getByRole("button", { name: "拒絕" })).toBeFocused();
  await expect(card.getByText("python main.py")).toBeHidden();
  await card.getByText("詳細").click();
  await expect(card.getByText("python main.py")).toBeVisible();
  await expect(card.getByText(/^執行位置：/)).toBeVisible();
  await expectAllZhHant(page);
  await card.getByRole("button", { name: "允許執行" }).click();
  await expect(card.getByText("已允許")).toBeVisible();
  await expect(page.getByText("程式跑完了。")).toBeVisible();
  await expect(page.getByText("執行指令", { exact: true })).toBeVisible();
  const calls = await page.evaluate(
    () =>
      (window as unknown as { __fakeAgent: { calls: unknown[][] } }).__fakeAgent
        .calls,
  );
  expect(calls.filter((c) => c[0] === "answer")).toEqual([
    ["answer", "e3", true],
  ]);
});

test("停止 during a turn", async ({ page }) => {
  const composer = await openAgent(page);
  await composer.fill("這個會等很久");
  await page.getByRole("button", { name: "送出" }).click();
  await expect(page.getByText("思考中…（3 秒）")).toBeVisible();
  await expect(page.getByRole("button", { name: "送出" })).toBeDisabled();
  await page.getByRole("button", { name: "停止" }).click();
  await expect(page.getByText("已停止")).toBeVisible();
  await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
  await expectAllZhHant(page);
});

test("交給 AI 代理 leaves its prompt in the composer, unsent", async ({
  page,
}) => {
  // The notice is read first, as in the packaged spec: the pane then opens at once.
  await openAgent(page);
  const checkin = page.getByRole("dialog", { name: /^明天/ });
  await page.addLocatorHandler(checkin, async () => {
    await checkin.getByRole("button", { name: "知道了" }).click();
  });
  // Client navigation, as a student goes: the router keeps what it has rendered.
  await page.getByRole("link", { name: "回到日曆" }).click();
  await expect(page.getByRole("heading", { name: "丟給 AI" })).toBeVisible();
  const capture = page.getByRole("region", { name: "丟給 AI" });
  await page.getByLabel("要丟給 AI 的內容").fill("E2E-AGENT 期末報告");
  await page.getByRole("button", { name: "丟給 AI", exact: true }).click();
  await capture.getByRole("button", { name: "加入待安排" }).click();
  const row = page
    .getByRole("region", { name: "待安排" })
    .getByRole("listitem")
    .filter({ hasText: "E2E 代理報告" })
    .first();
  await row.getByRole("link", { name: "交給 AI 代理" }).click();
  const composer = page.getByPlaceholder("想請 AI 代理做什麼？");
  await expect(composer).toHaveValue(/E2E 代理報告/);
  await expect(page).toHaveURL(/\/agent$/);
  // Still there after the URL dropped ?item=, and nothing was sent.
  await page.waitForTimeout(1000);
  await expect(composer).toHaveValue(/E2E 代理報告/);
  const calls = await page.evaluate(
    () =>
      (window as unknown as { __fakeAgent: { calls: unknown[][] } }).__fakeAgent
        .calls,
  );
  expect(calls.filter((c) => c[0] === "send")).toEqual([]);
  expect(calls.filter((c) => c[0] === "newConversation")).toHaveLength(1);
});
