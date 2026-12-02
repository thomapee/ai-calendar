import { pdfRequestAllowed, settleWithin } from "./pure";

const never = () => new Promise<never>(() => undefined);

it("passes a value or a rejection through", async () => {
  await expect(settleWithin(Promise.resolve(1), 100, "slow")).resolves.toBe(1);
  const c = new AbortController();
  await expect(
    settleWithin(Promise.resolve(2), 100, "slow", c.signal),
  ).resolves.toBe(2);
  await expect(
    settleWithin(Promise.reject(new Error("boom")), 100, "slow"),
  ).rejects.toThrow("boom");
});

it("rejects with the message when too slow", async () => {
  await expect(settleWithin(never(), 20, "太慢了")).rejects.toThrow("太慢了");
});

it("rejects with 已停止 when the signal aborts, also when already aborted", async () => {
  const c = new AbortController();
  const p = settleWithin(never(), 10_000, "slow", c.signal);
  c.abort();
  await expect(p).rejects.toThrow("已停止");
  await expect(settleWithin(never(), 10_000, "slow", c.signal)).rejects.toThrow(
    "已停止",
  );
});

it("lets the PDF page load inline data and allowed local files, nothing from the web", () => {
  const allow = (file: string) => file.toLowerCase().startsWith("c:\\work\\");
  expect(pdfRequestAllowed("data:image/png;base64,AA==", allow)).toBe(true);
  expect(pdfRequestAllowed("file:///C:/work/圖/a.png", allow)).toBe(true);
  expect(
    pdfRequestAllowed("file:///C:/Users/me/AppData/secret.json", allow),
  ).toBe(false);
  expect(pdfRequestAllowed("https://example.com/x.png?d=secret", allow)).toBe(
    false,
  );
  expect(pdfRequestAllowed("http://127.0.0.1/", allow)).toBe(false);
});
