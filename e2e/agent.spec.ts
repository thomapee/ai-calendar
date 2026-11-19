import { expect, test } from "@playwright/test";

test("the AI 代理 tab says it needs the desktop app in the web build", async ({
  page,
}) => {
  // The 明天 panel is modal and may open on the first visit of the day; close it whenever
  // it shows up, since it would block the clicks below.
  const checkin = page.getByRole("dialog", { name: /^明天/ });
  await page.addLocatorHandler(checkin, async () => {
    await checkin.getByRole("button", { name: "知道了" }).click();
  });
  await page.goto("/");
  await page.getByRole("link", { name: "AI 代理", exact: true }).click();
  await expect(page).toHaveURL(/\/agent$/);
  await expect(
    page.getByRole("heading", { name: "AI 代理", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("AI 代理只能在桌面版使用")).toBeVisible();
  await expect(page.getByText("開啟 AI 代理之前")).toHaveCount(0);
  await page.getByRole("link", { name: "回到日曆" }).click();
  await expect(page.getByRole("link", { name: "本週" })).toBeVisible();
});
