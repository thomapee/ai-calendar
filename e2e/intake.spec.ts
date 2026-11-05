import { expect, test } from "@playwright/test";
import { localMinutesToY } from "../src/components/planner/grid-geometry";
import {
  addDays,
  appTimeZone,
  localToUtcMs,
  mondayOf,
  todayIn,
} from "../src/lib/time";
import { closeCheckinIfOpen, column, saveSettings } from "./helpers";

const WEDNESDAY = 2;
const FRIDAY = 4;

// The server checks the import window against the real clock, so the calendars
// are dated relative to today: the Monday of next week, Asia/Taipei.
const tz = appTimeZone();
const W = mondayOf(addDays(todayIn(tz), 7));

const icsStamp = (date: string, time: string) =>
  new Date(localToUtcMs(date, time, tz))
    .toISOString()
    .replace(/[-:]|\.\d{3}/g, "");
const icsDate = (date: string) => date.replaceAll("-", "");
const ics = (events: string[][]) =>
  Buffer.from(
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Planner E2E//EN",
      ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]),
      "END:VCALENDAR",
      "",
    ].join("\r\n"),
  );

const busyIcs = ics([
  [
    "UID:council-meeting@e2e",
    `DTSTART:${icsStamp(addDays(W, 2), "18:00")}`,
    `DTEND:${icsStamp(addDays(W, 2), "20:00")}`,
    "SUMMARY:幹部會議",
  ],
  [
    "UID:campus-day@e2e",
    `DTSTART;VALUE=DATE:${icsDate(addDays(W, 4))}`,
    `DTEND;VALUE=DATE:${icsDate(addDays(W, 5))}`,
    "SUMMARY:校慶",
  ],
]);
const deadlinesIcs = ics([
  [
    "UID:assignment-3@e2e",
    `DTSTART:${icsStamp(addDays(W, 4), "23:59")}`,
    `DTEND:${icsStamp(addDays(W, 4), "23:59")}`,
    "SUMMARY:統計學 作業三",
  ],
]);

test("import calendars, plan around busy time, export, and review tomorrow", async ({
  page,
}) => {
  await page.clock.setFixedTime(`${W}T09:00:00+08:00`);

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
    buffer: Buffer,
    expected: string,
  ) => {
    await sourceForm.getByLabel("名稱").fill(label);
    await sourceForm.getByLabel("類型").selectOption({ label: role });
    await sourceForm
      .getByRole("combobox", { name: "來源" })
      .selectOption({ label: "檔案" });
    await sourceForm.locator(`input[type="file"]`).setInputFiles({
      name: "calendar.ics",
      mimeType: "text/calendar",
      buffer,
    });
    await sourceForm.getByRole("button", { name: "匯入", exact: true }).click();
    await expect(sourceForm.getByRole("status")).toContainText(expected);
  };
  await addSource("社團", "佔用時間", busyIcs, "新增 2");

  // 3. A deadline file source lands in the inbox
  await addSource("COOL", "截止日", deadlinesIcs, "新增 1");

  // 4. The imported events are shown, read-only, on the week
  await page.goto(`/?week=${W}`);
  await expect(page.getByTestId("day-column")).toHaveCount(7);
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
    targetPosition: { x: 20, y: localMinutesToY(18 * 60) },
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

  // 7. Dragging the bottom handle down two slots lengthens the block
  const block = column(page, FRIDAY).getByRole("button", {
    name: "統計學 作業三",
  });
  const slotPx = localMinutesToY(7 * 60 + 15);
  const box = await block.getByTestId("resize-handle").boundingBox();
  if (!box) throw new Error("resize handle is not visible");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + slotPx, { steps: 4 });
  await page.mouse.move(x, y + 2 * slotPx, { steps: 4 });
  await page.mouse.up();
  // 10:00–11:00 becomes 10:00–11:30: 1.5 h tall once the server has saved it.
  await expect
    .poll(async () => (await block.boundingBox())?.height)
    .toBeCloseTo(localMinutesToY(7 * 60 + 90), 0);

  // 8. Export carries the placed block with its new end
  const exported = await page.request.get("/api/export");
  expect(exported.headers()["content-type"]).toContain("text/calendar");
  const body = await exported.text();
  expect(body).toContain("BEGIN:VCALENDAR");
  expect(body).toContain("統計學 作業三");
  expect(body).toContain(`DTEND:${icsStamp(addDays(W, 4), "11:30")}`);

  // 9. The 明天 panel opens on demand and closes again
  await page.getByRole("button", { name: /^明天/ }).click();
  const dialog = page.getByRole("dialog", { name: /^明天/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "知道了" }).click();
  await expect(dialog).toHaveCount(0);
});

// planner.spec runs after this file and needs the inbox to hold a single item,
// so the imported deadline is completed even when the test above fails midway.
test.afterEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("day-column")).toHaveCount(7);
  // The 明天 panel is modal; it would block the click below.
  await closeCheckinIfOpen(page);
  const item = page
    .getByRole("region", { name: "待安排" })
    .getByRole("listitem")
    .filter({ hasText: "統計學 作業三" });
  if ((await item.count()) === 0) return;
  await item.getByRole("button", { name: "完成" }).click();
  await expect(item).toHaveCount(0);
});
