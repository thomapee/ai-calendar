import { act, renderHook } from "@testing-library/react";
import { useClock } from "./clock";

afterEach(() => vi.useRealTimers());

test("at midnight, today and the minutes move on together", () => {
  vi.useFakeTimers({ now: new Date(2026, 10, 24, 23, 59, 30) });
  const { result } = renderHook(() => useClock());
  expect(result.current).toEqual({ today: "2026-11-24", minutes: 1439 });
  act(() => void vi.advanceTimersByTime(60_000));
  expect(result.current).toEqual({ today: "2026-11-25", minutes: 0 });
});
