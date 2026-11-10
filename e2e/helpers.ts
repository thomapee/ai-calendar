import { expect, type Locator, type Page } from "@playwright/test";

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

/**
 * Drags `source` onto `target` at `position`, releasing only once the grid shows its drag
 * shading. `locator.dragTo` drops straight away, and a drop that arrives before React has
 * committed the drag state is ignored, which failed these specs under load.
 */
export async function dragOnto(
  page: Page,
  source: Locator,
  target: Locator,
  position: { x: number; y: number },
) {
  await source.hover();
  await page.mouse.down();
  // The first move starts the drag; the grid then renders its shading.
  await page.mouse.move(0, 0, { steps: 2 });
  await expect(page.locator("[data-shade]").first()).toBeAttached();
  // Bring the drop point into view: the grid is taller than the viewport.
  await target.evaluate((el, y) => {
    const marker = document.createElement("div");
    marker.style.cssText = `position:absolute;top:${y}px;height:1px;width:1px`;
    el.append(marker);
    marker.scrollIntoView({ block: "center" });
    marker.remove();
  }, position.y);
  const box = await target.boundingBox();
  if (!box) throw new Error("drop target is not visible");
  const x = box.x + position.x;
  const y = box.y + position.y;
  await page.mouse.move(x, y - 1, { steps: 3 });
  await page.mouse.move(x, y);
  await page.mouse.up();
}
