import { createKeepAlive } from "./keep-alive";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("ticks on the interval, never overlapping, until stopped", async () => {
  let calls = 0;
  let finish: () => void = () => undefined;
  const ka = createKeepAlive(() => {
    calls++;
    return new Promise<void>((r) => (finish = r));
  }, 1000);
  ka.start();
  ka.start();
  await vi.advanceTimersByTimeAsync(999);
  expect(calls).toBe(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(calls).toBe(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(calls).toBe(1);
  finish();
  await vi.advanceTimersByTimeAsync(1000);
  expect(calls).toBe(2);
  finish();
  ka.stop();
  await vi.advanceTimersByTimeAsync(5000);
  expect(calls).toBe(2);
});
