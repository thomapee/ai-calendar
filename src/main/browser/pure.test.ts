import {
  abortable,
  checkWebUrl,
  isRealLoadFailure,
  MAX_PAGE_CHARS,
  serialQueue,
  trimText,
  withTimeout,
} from "./pure";

describe("checkWebUrl", () => {
  it("accepts http and https", () => {
    expect(checkWebUrl("https://example.com/a?b=1")).toBe(
      "https://example.com/a?b=1",
    );
    expect(checkWebUrl("  http://example.com ")).toBe("http://example.com/");
  });

  it.each([
    "file:///C:/x.html",
    "data:text/html,hi",
    "javascript:1",
    "ftp://a.b",
    "example.com",
    "",
  ])("rejects %s", (url) => {
    expect(() => checkWebUrl(url)).toThrow("網址要以 http:// 或 https:// 開頭");
  });
});

describe("trimText", () => {
  it("leaves short text alone", () => {
    expect(trimText("abc", 10)).toEqual({ text: "abc", trimmed: false });
  });

  it("cuts long text and says so", () => {
    const r = trimText("a".repeat(50), 10);
    expect(r.trimmed).toBe(true);
    expect(r.text.startsWith("a".repeat(10))).toBe(true);
    expect(r.text).toContain("已截斷");
  });

  it("has a 40,000 character default", () => {
    expect(MAX_PAGE_CHARS).toBe(40_000);
  });
});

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

describe("serialQueue", () => {
  it("runs jobs one at a time, in order, even after a failure", async () => {
    const queue = serialQueue();
    const log: string[] = [];
    const job =
      (name: string, ms: number, fail = false) =>
      () =>
        new Promise<string>((resolve, reject) => {
          log.push(`start ${name}`);
          setTimeout(() => {
            log.push(`end ${name}`);
            if (fail) reject(new Error(name));
            else resolve(name);
          }, ms);
        });
    const a = queue(job("a", 30, true));
    const b = queue(job("b", 5));
    await expect(a).rejects.toThrow("a");
    await expect(b).resolves.toBe("b");
    expect(log).toEqual(["start a", "end a", "start b", "end b"]);
  });
});

describe("isRealLoadFailure", () => {
  it("counts a main-frame failure", () => {
    expect(isRealLoadFailure(-105, true)).toBe(true);
  });
  it("ignores ERR_ABORTED, which redirects and prevented navigations raise", () => {
    expect(isRealLoadFailure(-3, true)).toBe(false);
  });
  it("ignores sub-frames", () => {
    expect(isRealLoadFailure(-105, false)).toBe(false);
  });
});
