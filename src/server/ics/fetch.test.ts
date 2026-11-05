import { describe, expect, it, vi } from "vitest";
import { fetchIcs } from "./fetch";
import { IcsError } from "./parse";

const body = (text: string, init?: ResponseInit) =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response(text, init)));

describe("fetchIcs", () => {
  it("returns the response text", async () => {
    await expect(fetchIcs("https://x.test/a.ics", body("BEGIN"))).resolves.toBe(
      "BEGIN",
    );
  });

  it("rewrites webcal:// to https://", async () => {
    const impl = body("ok");
    await fetchIcs("webcal://x.test/a.ics", impl);
    expect(impl.mock.calls[0]?.[0]).toBe("https://x.test/a.ics");
  });

  it("passes a timeout signal", async () => {
    const impl = body("ok");
    await fetchIcs("https://x.test/a.ics", impl);
    const init = impl.mock.calls[0]?.[1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("turns a non-2xx status into an IcsError", async () => {
    const impl = body("oops", { status: 500 });
    await expect(fetchIcs("https://x.test/a.ics", impl)).rejects.toThrow(
      new IcsError("無法讀取行事曆：伺服器回應 500"),
    );
  });

  it("turns a timeout into an IcsError", async () => {
    const impl = vi.fn<typeof fetch>(() =>
      Promise.reject(new DOMException("timed out", "TimeoutError")),
    );
    await expect(fetchIcs("https://x.test/a.ics", impl)).rejects.toThrow(
      new IcsError("無法讀取行事曆：連線逾時"),
    );
  });

  it("turns a network failure into an IcsError", async () => {
    const impl = vi.fn<typeof fetch>(() =>
      Promise.reject(new TypeError("fetch failed")),
    );
    await expect(fetchIcs("https://x.test/a.ics", impl)).rejects.toBeInstanceOf(
      IcsError,
    );
  });

  it("rejects a body over 5 MB", async () => {
    const impl = body("x".repeat(6 * 1024 * 1024));
    await expect(fetchIcs("https://x.test/a.ics", impl)).rejects.toThrow(
      "檔案太大（上限 5 MB）",
    );
  });

  it("rejects an unsupported scheme without fetching", async () => {
    const impl = body("ok");
    await expect(fetchIcs("file:///etc/passwd", impl)).rejects.toBeInstanceOf(
      IcsError,
    );
    expect(impl).not.toHaveBeenCalled();
  });
});
