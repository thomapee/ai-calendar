import { expect, test } from "@playwright/test";

test("the 隨時問 tab says it needs the desktop app in the web build", async ({
  page,
}) => {
  // The 明天 panel is modal and may open on the first visit of the day; close it whenever
  // it shows up, since it would block the clicks below.
  const checkin = page.getByRole("dialog", { name: /^明天/ });
  await page.addLocatorHandler(checkin, async () => {
    await checkin.getByRole("button", { name: "知道了" }).click();
  });
  await page.goto("/");
  await page.getByRole("link", { name: "隨時問" }).click();
  await expect(page).toHaveURL(/\/agent$/);
  await expect(page.getByRole("heading", { name: "隨時問" })).toBeVisible();
  await expect(page.getByText("隨時問只能在桌面版使用")).toBeVisible();
  await expect(page.getByText("開啟隨時問之前")).toHaveCount(0);
  await page.getByRole("link", { name: "回到時程表" }).click();
  await expect(page.getByRole("link", { name: "本週" })).toBeVisible();
});
