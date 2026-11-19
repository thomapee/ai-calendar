import { expect, test, type Page } from "@playwright/test";
import { closeCheckinIfOpen } from "./helpers";

// The app talks to the mock in e2e/mock-deepseek.ts, never to DeepSeek.
test.describe.configure({ mode: "serial" });

async function openPlanner(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "丟給 AI" })).toBeVisible();
  await closeCheckinIfOpen(page);
}

const inbox = (page: Page) => page.getByRole("region", { name: "待安排" });
const capture = (page: Page) => page.getByRole("region", { name: "丟給 AI" });

test("capturing text and confirming adds the item to the inbox", async ({
  page,
}) => {
  await openPlanner(page);
  await page.getByLabel("要丟給 AI 的內容").fill("E2E-ITEM 寫一篇心得");
  await page.getByRole("button", { name: "丟給 AI", exact: true }).click();

  const card = capture(page)
    .getByRole("listitem")
    .filter({
      has: page.getByLabel("標題"),
    });
  await expect(card.getByLabel("標題")).toHaveValue("E2E 心得");
  await capture(page).getByRole("button", { name: "加入待安排" }).click();

  await expect(inbox(page).getByText("E2E 心得")).toBeVisible();
  await page.reload();
  await closeCheckinIfOpen(page);
  await expect(inbox(page).getByText("E2E 心得")).toBeVisible();
  await expect(
    capture(page).getByRole("button", { name: "加入待安排" }),
  ).toHaveCount(0);
});

test("an empty result says nothing was found", async ({ page }) => {
  await openPlanner(page);
  await page.getByLabel("要丟給 AI 的內容").fill("E2E-EMPTY");
  await page.getByRole("button", { name: "丟給 AI", exact: true }).click();
  await expect(page.getByText("沒有找到需要處理的事項")).toBeVisible();
});

test("an uploaded screenshot becomes a card to confirm, and can be removed", async ({
  page,
}) => {
  await openPlanner(page);
  await page.getByLabel("選擇圖片").setInputFiles("e2e/fixtures/capture.png");

  const card = capture(page)
    .getByRole("listitem")
    .filter({
      has: page.getByLabel("標題"),
    });
  await expect(card.getByLabel("標題")).toHaveValue("E2E 小考");
  await expect(card.getByText("請確認日期")).toBeVisible();

  await card.getByRole("button", { name: "移除" }).click();
  await expect(capture(page).getByLabel("標題")).toHaveCount(0);
  await page.reload();
  await closeCheckinIfOpen(page);
  await expect(capture(page).getByLabel("標題")).toHaveCount(0);
});

test("splitting an item proposes steps that can be added", async ({ page }) => {
  await openPlanner(page);
  const row = inbox(page)
    .getByRole("listitem")
    .filter({
      has: page.getByText("E2E 心得"),
    });
  await row.getByRole("button", { name: "拆成步驟" }).click();

  await expect(row.getByLabel("步驟 3 名稱")).toBeVisible();
  await expect(row.getByLabel("步驟 4 名稱")).toHaveCount(0);
  await row.getByRole("button", { name: "加入步驟" }).click();

  await expect(row.getByText("整理重點")).toBeVisible();
  await expect(row.getByText("修改並繳交")).toBeVisible();
  await expect(row.getByRole("button", { name: "加入步驟" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "拆成步驟" })).toHaveCount(0);

  // Leave the inbox as it was for later specs.
  await row.getByRole("button", { name: "不做了" }).first().click();
  await expect(inbox(page).getByText("E2E 心得")).toHaveCount(0);
});
