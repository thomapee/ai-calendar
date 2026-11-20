// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PROMPT_LENGTH, checkPrompt, parseAnswer, throttle } from "./ipc";

describe("checkPrompt", () => {
  it("accepts a non-blank string up to 8,000 characters", () => {
    expect(MAX_PROMPT_LENGTH).toBe(8000);
    expect(checkPrompt("幫我拆解期末報告")).toBe("幫我拆解期末報告");
    expect(checkPrompt("x".repeat(MAX_PROMPT_LENGTH))).toHaveLength(8000);
  });

  it.each([undefined, null, 5, {}, ["x"], "", "   \n", "x".repeat(8001)])(
    "rejects %j",
    (raw) => {
      expect(checkPrompt(raw)).toBeNull();
    },
  );
});

describe("parseAnswer", () => {
  it("accepts an ask id and a boolean", () => {
    expect(parseAnswer({ askId: "e12", allow: true })).toEqual({
      askId: "e12",
      allow: true,
    });
    expect(parseAnswer({ askId: "x".repeat(64), allow: false })).toEqual({
      askId: "x".repeat(64),
      allow: false,
    });
  });

  it.each([
    null,
    undefined,
    "e1",
    [],
    { askId: 5, allow: true },
    { askId: "", allow: true },
    { askId: "x".repeat(65), allow: true },
    { askId: "e1", allow: "true" },
    { askId: "e1", allow: 1 },
    { askId: "e1" },
  ])("refuses non-strings, long ids and a non-boolean allow: %j", (raw) => {
    expect(parseAnswer(raw)).toBeNull();
  });
});

describe("throttle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("delivers the last value within 100 ms and at most 10 per second", () => {
    const seen: number[] = [];
    const push = throttle((n: number) => seen.push(n));
    for (let i = 1; i <= 1000; i++) {
      push(i);
      vi.advanceTimersByTime(1);
    }
    expect(seen.length).toBeLessThanOrEqual(10);
    vi.advanceTimersByTime(100);
    expect(seen.at(-1)).toBe(1000);
    expect(seen.length).toBeLessThanOrEqual(11);
  });

  it("a single value arrives within 100 ms", () => {
    const seen: string[] = [];
    const push = throttle((s: string) => seen.push(s));
    push("a");
    vi.advanceTimersByTime(99);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["a"]);
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual(["a"]);
  });
});
