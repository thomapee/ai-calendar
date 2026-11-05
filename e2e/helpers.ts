import { expect, type Page } from "@playwright/test";

export const column = (page: Page, index: number) =>
  page.getByTestId("day-column").nth(index);

export async function saveSettings(page: Page) {
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/settings"),
  );
  await page.getByRole("button", { name: "儲存設定" }).click();
  await saved;
}

/**
 * The 明天 panel opens on the first visit of a local day, so which spec sees
 * it depends on run order. Call this once planner content is visible: the panel
 * is server-rendered with the week, so the check is deterministic by then.
 */
export async function closeCheckinIfOpen(page: Page) {
  const dialog = page.getByRole("dialog", { name: /^明天/ });
  if ((await dialog.count()) === 0) return;
  await dialog.getByRole("button", { name: "知道了" }).click();
  await expect(dialog).toHaveCount(0);
}
