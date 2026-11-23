import { checkWebUrl, trimText, withTimeout, MAX_PAGE_CHARS } from "./pure";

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
