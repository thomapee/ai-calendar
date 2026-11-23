import { abortable, withTimeout } from "./pure";

describe("withTimeout", () => {
  it("passes the value through", async () => {
    await expect(withTimeout(Promise.resolve(1), 100, "slow")).resolves.toBe(1);
  });

  it("rejects with the message when too slow", async () => {
    await expect(
      withTimeout(new Promise(() => undefined), 20, "太慢了"),
    ).rejects.toThrow("太慢了");
  });

  it("passes a rejection through", async () => {
    await expect(
      withTimeout(Promise.reject(new Error("boom")), 100, "slow"),
    ).rejects.toThrow("boom");
  });
});

describe("abortable", () => {
  it("passes the value through without a signal or when not aborted", async () => {
    await expect(abortable(Promise.resolve(1), undefined)).resolves.toBe(1);
    const c = new AbortController();
    await expect(abortable(Promise.resolve(2), c.signal)).resolves.toBe(2);
  });

  it("rejects with 已停止 when the signal aborts while waiting", async () => {
    const c = new AbortController();
    const p = abortable(new Promise(() => undefined), c.signal);
    c.abort();
    await expect(p).rejects.toThrow("已停止");
  });

  it("rejects at once when already aborted", async () => {
    const c = new AbortController();
    c.abort();
    await expect(
      abortable(new Promise(() => undefined), c.signal),
    ).rejects.toThrow("已停止");
  });
});
