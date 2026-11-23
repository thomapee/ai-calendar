import { quitGuard, startFailureMessage } from "./lifecycle";

const event = () => ({ preventDefault: vi.fn() });

const coded = (code: string, message: string) =>
  Object.assign(new Error(message), { code });

describe("startFailureMessage", () => {
  it("does not repeat the dialog title", () => {
    expect(startFailureMessage(new Error("x"))).not.toContain("無法啟動");
  });

  it("blames a locked data file only for EBUSY, EPERM and EACCES", () => {
    for (const code of ["EBUSY", "EPERM", "EACCES"]) {
      const m = startFailureMessage(coded(code, `${code}: nope`));
      expect(m).toContain(`${code}: nope`);
      expect(m).toContain("鎖住");
    }
  });

  it("shows any other reason plainly", () => {
    const m = startFailureMessage(coded("ENOSPC", "ENOSPC: disk full"));
    expect(m).toContain("ENOSPC: disk full");
    expect(m).not.toContain("鎖住");
    expect(startFailureMessage("boom")).toContain("boom");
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

  it("does not quit when the student reopened a window meanwhile, and can hold again", async () => {
    let open = false;
    const cleanup = vi.fn(() => Promise.resolve());
    const quit = vi.fn();
    const guard = quitGuard({
      needsCleanup: () => true,
      cleanup,
      quit,
      keepRunning: () => open,
      timeoutMs: 1000,
    });
    open = true;
    guard(event());
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(quit).not.toHaveBeenCalled();
    expect(guard.exiting()).toBe(false);
    open = false;
    guard(event()); // the next quit is held and cleaned up again
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1));
    expect(guard.exiting()).toBe(true);
  });
});
