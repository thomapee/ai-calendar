import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { localMinutesToY } from "../src/components/planner/grid-geometry";
import { addDays, appTimeZone, mondayOf, todayIn } from "../src/lib/time";
import { closeCheckinIfOpen, column, dragOnto } from "./helpers";

const TOKEN = "e2e-mcp-token";
const THURSDAY = 3;
const FRIDAY = 4;
const SATURDAY = 5;

// Planned next week, so the proposals are in the future whatever day this runs.
const W = mondayOf(addDays(todayIn(appTimeZone()), 7));
const at = (offset: number, time: string) =>
  `${addDays(W, offset)}T${time}:00+08:00`;
const dueDate = addDays(W, 14);

type Change =
  | { op: "add"; itemId: string; start: string; end: string }
  | { op: "move"; blockId: string; start: string; end: string }
  | { op: "remove"; blockId: string };

async function rpc(
  request: APIRequestContext,
  name: string,
  args: object,
): Promise<{ isError?: boolean; data: unknown }> {
  const res = await request.post("/mcp", {
    headers: { Authorization: `Bearer ${TOKEN}` },
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
  });
  expect(res.status()).toBe(200);
  const { result } = (await res.json()) as {
    result: { isError?: boolean; content: { text: string }[] };
  };
  const text = result.content[0]?.text ?? "";
  return {
    isError: result.isError,
    data: result.isError ? text : JSON.parse(text),
  };
}

async function propose(
  request: APIRequestContext,
  summary: string,
  changes: Change[],
) {
  const out = await rpc(request, "propose_changes", { summary, changes });
  expect(out.isError, String(out.data)).toBeFalsy();
  return out.data as { previewId: string; conflicts: unknown[] };
}

/** Opens the current week with the 明天 panel closed. */
async function home(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("day-column")).toHaveCount(7);
  await closeCheckinIfOpen(page);
}

/** Creates an open item through the form and returns its id. */
async function createItem(
  page: Page,
  request: APIRequestContext,
  title: string,
  due: string,
) {
  await home(page);
  await page.getByLabel("標題").fill(title);
  await page
    .getByRole("group", { name: "截止", exact: true })
    .getByLabel("日期")
    .fill(due);
  await page
    .getByRole("group", { name: "截止", exact: true })
    .getByLabel("時間")
    .fill("23:59");
  await page.getByRole("button", { name: "新增", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "待安排" }).getByText(title),
  ).toBeVisible();
  const { data } = await rpc(request, "list_inbox", {});
  const item = (data as { items: { id: string; title: string }[] }).items.find(
    (i) => i.title === title,
  );
  if (!item) throw new Error(`Item ${title} not found`);
  return item.id;
}

async function blocksOf(request: APIRequestContext, itemId: string) {
  const { data } = await rpc(request, "get_item", { itemId });
  return (data as { blocks: { id: string; start: string }[] }).blocks;
}

const banner = (page: Page, count: number) =>
  page.getByText(`AI 代理提出了 ${count} 項日曆變更`);
const ghosts = (scope: Page | Locator) => scope.getByTestId("preview-ghost");
const applyButton = (page: Page) =>
  page.getByRole("button", { name: "套用", exact: true });
const cancelButton = (page: Page) =>
  page.getByRole("button", { name: "不套用", exact: true });
const ackBox = (page: Page) => page.getByLabel("我知道有衝突，仍要套用");

// The 明天 panel opens on the first visit of a day and records that it was seen only when closed.
// Settle that once, so a dev-server reload in a later test cannot bring the dialog back.
test.beforeAll(async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL });
  await page.goto("/");
  await expect(page.getByTestId("day-column")).toHaveCount(7);
  const dialog = page.getByRole("dialog", { name: /^明天/ });
  // It can appear a second after the grid, once the page has re-rendered.
  await dialog.waitFor({ timeout: 5000 }).catch(() => undefined);
  if ((await dialog.count()) > 0) {
    await dialog.getByRole("button", { name: "知道了" }).click();
    // The panel unmounts once the server has recorded the visit.
    await expect(dialog).toHaveCount(0);
  }
  await page.close();
});

test("a proposal without conflicts shows ghosts and applies as a real block", async ({
  page,
  request,
}) => {
  const itemId = await createItem(page, request, "預覽 無衝突", dueDate);
  await propose(request, "排一段讀書時間", [
    {
      op: "add",
      itemId,
      start: at(THURSDAY, "14:00"),
      end: at(THURSDAY, "15:00"),
    },
  ]);

  await home(page);
  await expect(banner(page, 1)).toBeVisible();
  await page.getByRole("button", { name: "查看" }).click();
  await expect(page).toHaveURL(/\?preview=/);
  await expect(
    page.getByRole("heading", { name: "排一段讀書時間" }),
  ).toBeVisible();
  await expect(ghosts(column(page, THURSDAY))).toHaveCount(1);
  await expect(ackBox(page)).toHaveCount(0);

  // Watch for the "already handled" error flashing while the URL drops ?preview=.
  await page.evaluate(() => {
    const w = window as unknown as { __flash: boolean };
    w.__flash = false;
    new MutationObserver(() => {
      if (document.body.innerText.includes("這份變更已經處理過了"))
        w.__flash = true;
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  await applyButton(page).click();
  await expect(page).not.toHaveURL(/preview=/);
  await expect(ghosts(page)).toHaveCount(0);
  await expect(column(page, THURSDAY).getByText("預覽 無衝突")).toBeVisible();
  await expect(banner(page, 1)).toHaveCount(0);
  const flashed = await page.evaluate(
    () => (window as unknown as { __flash: boolean }).__flash,
  );
  test.info().annotations.push({
    type: "flash",
    description: `already-handled error flashed after apply: ${flashed}`,
  });
  expect(flashed).toBe(false);
});

test("a proposal with conflicts needs the box ticked before it applies", async ({
  page,
  request,
}) => {
  // The block would end after the deadline (Friday).
  const itemId = await createItem(
    page,
    request,
    "預覽 有衝突",
    addDays(W, FRIDAY),
  );
  const { conflicts } = await propose(request, "排在截止後", [
    {
      op: "add",
      itemId,
      start: at(SATURDAY, "10:00"),
      end: at(SATURDAY, "11:00"),
    },
  ]);
  expect(conflicts).toHaveLength(1);

  await home(page);
  await page.getByRole("button", { name: "查看" }).click();
  await expect(ackBox(page)).toBeVisible();
  await expect(applyButton(page)).toBeDisabled();
  await ackBox(page).check();
  await expect(applyButton(page)).toBeEnabled();
  await applyButton(page).click();
  await expect(page).not.toHaveURL(/preview=/);
  await expect(column(page, SATURDAY).getByText("預覽 有衝突")).toBeVisible();
});

test("a calendar change after the panel opened asks for a new acknowledgement", async ({
  page,
  request,
}) => {
  const itemId = await createItem(page, request, "預覽 過期", dueDate);
  const a = at(FRIDAY, "10:00");
  const b = at(FRIDAY, "14:00");
  const moved = at(FRIDAY, "16:00");
  await propose(request, "先排兩段", [
    { op: "add", itemId, start: a, end: at(FRIDAY, "11:00") },
    { op: "add", itemId, start: b, end: at(FRIDAY, "15:00") },
  ]);
  await home(page);
  await page.getByRole("button", { name: "查看" }).click();
  await applyButton(page).click();
  await expect(page).not.toHaveURL(/preview=/);
  const blockA = (await blocksOf(request, itemId)).find(
    (x) => Date.parse(x.start) === Date.parse(a),
  )!.id;

  // Propose moving the 10:00 block to a free 16:00 slot, and open the panel.
  await propose(request, "把上午那段挪到下午", [
    { op: "move", blockId: blockA, start: moved, end: at(FRIDAY, "17:00") },
  ]);
  await home(page);
  await page.getByRole("button", { name: "查看" }).click();
  await expect(applyButton(page)).toBeEnabled();
  await expect(ackBox(page)).toHaveCount(0);
  // The block being moved is marked where it stands now.
  const from = column(page, FRIDAY).locator("[data-preview-from]");
  await expect(from).toHaveCount(1);
  await expect(from).toContainText("移動前");
  await expect(from).toContainText("預覽 過期");

  // Meanwhile, in another tab, the 14:00 block is dragged onto the 16:00 slot.
  const other = await page.context().newPage();
  await other.goto(`/?week=${W}`);
  await closeCheckinIfOpen(other);
  const blocks = column(other, FRIDAY).getByText("預覽 過期");
  await expect(blocks).toHaveCount(2);
  await dragOnto(other, blocks.last(), column(other, FRIDAY), {
    x: 20,
    y: localMinutesToY(16 * 60),
  });
  // The 16:00 slot is free (the preview is not a block), so the drop needs no confirmation;
  // the stored block is the signal that it landed.
  await expect
    .poll(async () =>
      (await blocksOf(request, itemId)).filter(
        (x) => Date.parse(x.start) === Date.parse(moved),
      ),
    )
    .toHaveLength(1);
  await other.close();

  // The first tab still shows no conflict. Apply finds the new one and applies nothing.
  await applyButton(page).click();
  await expect(ackBox(page)).toBeVisible();
  await expect(ackBox(page)).not.toBeChecked();
  await expect(applyButton(page)).toBeDisabled();
  await expect(page).toHaveURL(/\?preview=/);
  const unchanged = (await blocksOf(request, itemId)).find(
    (x) => x.id === blockA,
  );
  expect(Date.parse(unchanged!.start)).toBe(Date.parse(a));

  await ackBox(page).check();
  await expect(applyButton(page)).toBeEnabled();
  await applyButton(page).click();
  await expect(page).not.toHaveURL(/preview=/);
  const applied = (await blocksOf(request, itemId)).find(
    (x) => x.id === blockA,
  );
  expect(Date.parse(applied!.start)).toBe(Date.parse(moved));
});

test("a second proposal replaces the first and the banner shows the new count", async ({
  page,
  request,
}) => {
  const itemId = await createItem(page, request, "預覽 取代", dueDate);
  await propose(request, "第一份", [
    {
      op: "add",
      itemId,
      start: at(THURSDAY, "09:00"),
      end: at(THURSDAY, "10:00"),
    },
  ]);
  await home(page);
  await expect(banner(page, 1)).toBeVisible();

  const second = await propose(request, "第二份", [
    {
      op: "add",
      itemId,
      start: at(THURSDAY, "09:00"),
      end: at(THURSDAY, "10:00"),
    },
    {
      op: "add",
      itemId,
      start: at(THURSDAY, "11:00"),
      end: at(THURSDAY, "12:00"),
    },
  ]);
  // The banner polls every 5 s.
  await expect(banner(page, 2)).toBeVisible({ timeout: 20_000 });
  await expect(banner(page, 1)).toHaveCount(0);
  await page.getByRole("button", { name: "查看" }).click();
  await expect(page).toHaveURL(new RegExp(`preview=${second.previewId}`));
  await expect(page.getByRole("heading", { name: "第二份" })).toBeVisible();
  await expect(ghosts(column(page, THURSDAY))).toHaveCount(2);
  await cancelButton(page).click();
  await expect(page).not.toHaveURL(/preview=/);
});

test("cancel removes the banner and the ghosts and adds nothing", async ({
  page,
  request,
}) => {
  const itemId = await createItem(page, request, "預覽 取消", dueDate);
  await propose(request, "不要的提案", [
    {
      op: "add",
      itemId,
      start: at(THURSDAY, "16:00"),
      end: at(THURSDAY, "17:00"),
    },
  ]);
  await home(page);
  await page.getByRole("button", { name: "查看" }).click();
  await expect(ghosts(column(page, THURSDAY))).toHaveCount(1);
  await cancelButton(page).click();
  await expect(page).not.toHaveURL(/preview=/);
  await expect(ghosts(page)).toHaveCount(0);
  await expect(banner(page, 1)).toHaveCount(0);
  await expect(column(page, THURSDAY).getByText("預覽 取消")).toHaveCount(0);
});

test("a removal marks the block in place and cancel leaves it", async ({
  page,
  request,
}) => {
  const itemId = await createItem(page, request, "預覽 刪除", dueDate);
  const start = at(THURSDAY, "18:00");
  await propose(request, "先排一段", [
    { op: "add", itemId, start, end: at(THURSDAY, "19:00") },
  ]);
  await home(page);
  await page.getByRole("button", { name: "查看" }).click();
  await applyButton(page).click();
  await expect(page).not.toHaveURL(/preview=/);
  const blockId = (await blocksOf(request, itemId)).find(
    (x) => Date.parse(x.start) === Date.parse(start),
  )!.id;

  await propose(request, "不要這段了", [{ op: "remove", blockId }]);
  await home(page);
  await page.getByRole("button", { name: "查看" }).click();
  const removed = column(page, THURSDAY).locator("[data-preview-removed]");
  await expect(removed).toHaveCount(1);
  await expect(removed).toContainText("刪除");
  await expect(removed).toContainText("預覽 刪除");
  await cancelButton(page).click();
  await expect(page).not.toHaveURL(/preview=/);
  await expect(
    column(page, THURSDAY).locator("[data-preview-removed]"),
  ).toHaveCount(0);
  await expect(column(page, THURSDAY).getByText("預覽 刪除")).toHaveCount(1);
  expect(await blocksOf(request, itemId)).toHaveLength(1);
});

test("/mcp refuses a request without the Bearer token", async ({ request }) => {
  const body = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  expect((await request.post("/mcp", { data: body })).status()).toBe(401);
  expect(
    (
      await request.post("/mcp", {
        headers: { Authorization: "Bearer wrong" },
        data: body,
      })
    ).status(),
  ).toBe(401);
});
