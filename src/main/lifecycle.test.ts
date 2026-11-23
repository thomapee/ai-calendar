import { quitGuard, startFailureMessage } from "./lifecycle";

const event = () => ({ preventDefault: vi.fn() });

describe("startFailureMessage", () => {
  it("names the app, the reason and what to try", () => {
    const m = startFailureMessage(new Error("EBUSY: resource busy"));
    expect(m).toContain("AI日曆 無法啟動");
    expect(m).toContain("EBUSY: resource busy");
    expect(m).toContain("重新開啟");
  });
});

describe("quitGuard", () => {
  it("lets an idle app quit", () => {
    const cleanup = vi.fn(() => Promise.resolve());
    const e = event();
    quitGuard({
      needsCleanup: () => false,
      cleanup,
      quit: vi.fn(),
      timeoutMs: 100,
    })(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
  });

  it("holds the quit, cleans up once, then quits and lets the next quit through", async () => {
    const cleanup = vi.fn(() => Promise.resolve());
    const quit = vi.fn();
    const guard = quitGuard({
      needsCleanup: () => true,
      cleanup,
      quit,
      timeoutMs: 1000,
    });
    const first = event();
    guard(first);
    const again = event();
    guard(again); // a second quit request while cleaning up
    expect(first.preventDefault).toHaveBeenCalled();
    expect(again.preventDefault).toHaveBeenCalled();
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1));
    expect(cleanup).toHaveBeenCalledTimes(1);
    const last = event();
    guard(last);
    expect(last.preventDefault).not.toHaveBeenCalled();
  });

  it("quits anyway when cleanup hangs", async () => {
    vi.useFakeTimers();
    const quit = vi.fn();
    quitGuard({
      needsCleanup: () => true,
      cleanup: () => new Promise<void>(() => undefined),
      quit,
      timeoutMs: 3000,
    })(event());
    await vi.advanceTimersByTimeAsync(3000);
    expect(quit).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("quits anyway when cleanup fails", async () => {
    const quit = vi.fn();
    quitGuard({
      needsCleanup: () => true,
      cleanup: () => Promise.reject(new Error("x")),
      quit,
      timeoutMs: 1000,
    })(event());
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1));
  });
});
