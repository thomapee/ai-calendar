import { expect, test, type Page } from "@playwright/test";
import { localMinutesToY } from "../src/components/planner/grid-geometry";

const MONDAY = 0;
const TUESDAY = 1;
const WEDNESDAY = 2;

const column = (page: Page, index: number) =>
  page.getByTestId("day-column").nth(index);

async function saveSettings(page: Page) {
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/settings"),
  );
  await page.getByRole("button", { name: "儲存設定" }).click();
  await saved;
}

test("plan a week: setup, add work, drag onto the grid, clash, done", async ({
  page,
}) => {
  await page.clock.setFixedTime("2026-11-16T09:00:00+08:00");

  // 1. Setup
  await page.goto("/settings");
  await page.getByLabel("開始日").fill("2026-09-14");
  await page.getByLabel("結束日").fill("2027-01-10");
  await saveSettings(page);

  await page.getByLabel("課程名稱").fill("統計學");
  await page.getByRole("button", { name: "新增課程" }).click();
  const courseCard = page.getByRole("listitem").filter({ hasText: "統計學" });
  await expect(courseCard.getByText("刪除課程")).toBeVisible();
  await courseCard.getByLabel("星期").selectOption({ label: "一" });
  await courseCard.getByLabel("開始").fill("10:20");
  await courseCard.getByLabel("結束").fill("12:10");
  await courseCard.getByRole("button", { name: "新增上課時間" }).click();
  await expect(courseCard.getByText("週一 10:20–12:10")).toBeVisible();

  const commitmentForm = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "新增行程" }) });
  await commitmentForm.getByLabel("名稱").fill("打工");
  await commitmentForm.getByLabel("星期").selectOption({ label: "三" });
  await commitmentForm.getByLabel("開始").fill("19:00");
  await commitmentForm.getByLabel("結束").fill("21:00");
  await commitmentForm.getByRole("button", { name: "新增行程" }).click();
  await expect(page.getByText("週三 19:00–21:00")).toBeVisible();

  // 2. The week shows the class, the commitment and the semester week
  await page.goto("/?week=2026-11-16");
  // The first visit of a day opens the 明天 panel on its own; close it.
  const checkinDialog = page.getByRole("dialog");
  await expect(async () => {
    if (await checkinDialog.isVisible()) {
      await page.getByRole("button", { name: "知道了" }).click();
    }
    await expect(checkinDialog).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  await expect(page.getByText("第 10 週")).toBeVisible();
  await expect(column(page, MONDAY).getByText("統計學")).toBeVisible();
  await expect(column(page, WEDNESDAY).getByText("打工")).toBeVisible();

  // 3. Item with two steps
  await page.getByLabel("標題").fill("統計學 期中報告");
  await page.getByLabel("課程").selectOption({ label: "統計學" });
  await page.getByLabel("截止日期").fill("2026-11-20");
  await page.getByLabel("截止時間").fill("23:59");
  await page.getByRole("button", { name: "新增", exact: true }).click();
  const inbox = page.getByRole("region", { name: "待安排" });
  await expect(inbox.getByText("統計學 期中報告")).toBeVisible();

  const addStep = async (title: string, minutes: number) => {
    await inbox.getByLabel("步驟名稱").fill(title);
    await inbox.getByLabel("步驟分鐘").fill(String(minutes));
    await inbox.getByRole("button", { name: "新增步驟" }).click();
    await expect(inbox.getByLabel(`拖曳 ${title}`)).toBeVisible();
  };
  await addStep("找資料", 60);
  await addStep("寫大綱", 45);

  // 4. Drag a step onto Tuesday 19:30
  await inbox.getByLabel("拖曳 找資料").dragTo(column(page, TUESDAY), {
    targetPosition: { x: 20, y: localMinutesToY(19 * 60 + 30) },
  });
  const block = column(page, TUESDAY).getByText("統計學：找資料");
  await expect(block).toBeVisible();
  await expect(inbox.getByText("已排")).toBeVisible();

  // 5. A clashing drop asks for confirmation; cancelling adds nothing
  await inbox.getByLabel("拖曳 寫大綱").dragTo(column(page, MONDAY), {
    targetPosition: { x: 20, y: localMinutesToY(10 * 60 + 30) },
  });
  const bar = page.getByRole("alert").filter({ hasText: "會撞到" });
  await expect(bar).toContainText("會撞到 統計學（10:20–12:10）");
  await page.getByRole("button", { name: "取消" }).click();
  await expect(bar).toHaveCount(0);
  await expect(column(page, MONDAY).getByText("統計學：寫大綱")).toHaveCount(0);

  // 6. Mark the Tuesday block done
  await block.click();
  await page.getByRole("menuitem", { name: "完成" }).click();
  await expect(
    column(page, TUESDAY).getByText("✓ 統計學：找資料"),
  ).toBeVisible();
});
