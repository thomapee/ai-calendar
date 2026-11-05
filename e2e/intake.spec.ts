import { expect, test } from "@playwright/test";
import { localMinutesToY } from "../src/components/planner/grid-geometry";
import { closeCheckinIfOpen, column, saveSettings } from "./helpers";

const WEDNESDAY = 2;
const FRIDAY = 4;

test("import calendars, plan around busy time, export, and review tomorrow", async ({
  page,
}) => {
  await page.clock.setFixedTime("2026-11-16T09:00:00+08:00");

  // 1. Semester and a course
  await page.goto("/settings");
  await page.getByLabel("開始日").fill("2026-09-14");
  await page.getByLabel("結束日").fill("2027-01-10");
  await saveSettings(page);

  await page.getByLabel("課程名稱").fill("線性代數");
  await page.getByRole("button", { name: "新增課程" }).click();
  const courseCard = page.getByRole("listitem").filter({ hasText: "線性代數" });
  await expect(courseCard.getByText("刪除課程")).toBeVisible();
  await courseCard.getByLabel("星期").selectOption({ label: "二" });
  await courseCard.getByLabel("開始").fill("10:20");
  await courseCard.getByLabel("結束").fill("12:10");
  await courseCard.getByRole("button", { name: "新增上課時間" }).click();
  await expect(courseCard.getByText("週二 10:20–12:10")).toBeVisible();

  // 2. A busy-time file source
  const sourceForm = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "匯入", exact: true }) });
  const addSource = async (
    label: string,
    role: string,
    file: string,
    expected: string,
  ) => {
    await sourceForm.getByLabel("名稱").fill(label);
    await sourceForm.getByLabel("類型").selectOption({ label: role });
    await sourceForm
      .getByRole("combobox", { name: "來源" })
      .selectOption({ label: "檔案" });
    await sourceForm
      .locator(`input[type="file"]`)
      .setInputFiles(`e2e/fixtures/${file}`);
    await sourceForm.getByRole("button", { name: "匯入", exact: true }).click();
    await expect(sourceForm.getByRole("status")).toContainText(expected);
  };
  await addSource("社團", "佔用時間", "busy.ics", "新增 2");

  // 3. A deadline file source lands in the inbox
  await addSource("COOL", "截止日", "deadlines.ics", "新增 1");

  // 4. The imported events are shown, read-only, on the week
  await page.goto("/?week=2026-11-16");
  await expect(page.getByText("第 10 週")).toBeVisible();
  await closeCheckinIfOpen(page);
  await expect(
    column(page, WEDNESDAY).getByRole("group", { name: "幹部會議（匯入）" }),
  ).toBeVisible();
  await expect(
    page
      .getByTestId("all-day-strip")
      .nth(FRIDAY)
      .getByRole("group", { name: "校慶（匯入）" }),
  ).toBeVisible();
  const inbox = page.getByRole("region", { name: "待安排" });
  await expect(inbox.getByText("統計學 作業三")).toBeVisible();

  // 5. Dropping onto the imported meeting asks for confirmation
  const handle = inbox.getByLabel("拖曳 統計學 作業三");
  await handle.dragTo(column(page, WEDNESDAY), {
    targetPosition: { x: 20, y: localMinutesToY(18 * 60 + 30) },
  });
  const bar = page.getByRole("alert").filter({ hasText: "會撞到" });
  await expect(bar).toContainText("會撞到 幹部會議（18:00–20:00）");
  await page.getByRole("button", { name: "取消" }).click();
  await expect(bar).toHaveCount(0);
  await expect(column(page, WEDNESDAY).getByText("統計學 作業三")).toHaveCount(
    0,
  );

  // 6. An all-day event does not block a drop on its day
  await handle.dragTo(column(page, FRIDAY), {
    targetPosition: { x: 20, y: localMinutesToY(10 * 60) },
  });
  await expect(column(page, FRIDAY).getByText("統計學 作業三")).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "會撞到" }),
  ).toHaveCount(0);

  // 7. Export carries the placed block
  const exported = await page.request.get("/api/export");
  expect(exported.headers()["content-type"]).toContain("text/calendar");
  const body = await exported.text();
  expect(body).toContain("BEGIN:VCALENDAR");
  expect(body).toContain("統計學 作業三");

  // 8. The 明天 panel opens on demand and closes again
  await page.getByRole("button", { name: /^明天/ }).click();
  const dialog = page.getByRole("dialog", { name: /^明天/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "知道了" }).click();
  await expect(dialog).toHaveCount(0);

  // Leave the shared inbox as planner.spec expects to find it: one item at a time.
  await inbox
    .getByRole("listitem")
    .filter({ hasText: "統計學 作業三" })
    .getByRole("button", { name: "完成" })
    .click();
  await expect(inbox.getByText("統計學 作業三")).toHaveCount(0);
});
