import { describe, expect, it } from "vitest";
import { estimateMonthNtd, type UsageRow } from "./ai-cost";

const row = (
  kind: UsageRow["kind"],
  promptTokens: number | null,
  outputTokens: number | null,
  createdAt: string,
): UsageRow => ({ kind, promptTokens, outputTokens, createdAt });

describe("estimateMonthNtd", () => {
  // 2026-11-20 10:00 in Taipei.
  const now = Date.parse("2026-11-20T02:00:00Z");

  it("prices capture, split and the agent at Hydrogen, at NT$32 per US$", () => {
    const rows = [
      // Hydrogen: 100k × $1.50/M + 10k × $7.50/M = $0.225
      row("capture", 60_000, 6_000, "2026-11-03T01:00:00.000Z"),
      row("split", 40_000, 4_000, "2026-11-10T01:00:00.000Z"),
      // Hydrogen: 40k × $1.50/M + 2k × $7.50/M = $0.075
      row("agent", 40_000, 2_000, "2026-11-19T01:00:00.000Z"),
      // A failed call with no usage costs nothing.
      row("capture", null, null, "2026-11-19T02:00:00.000Z"),
    ];
    // $0.30 × 32 = NT$9.6 → NT$10
    expect(estimateMonthNtd(rows, now, "Asia/Taipei")).toBe(10);
  });

  it("counts only this month in Taipei time", () => {
    const rows = [
      // 2026-10-31 23:30 in Taipei: last month.
      row("agent", 1_000_000, 0, "2026-10-31T15:30:00.000Z"),
      // 2026-11-01 00:30 in Taipei: this month ($1.50 × 32 = NT$48).
      row("agent", 1_000_000, 0, "2026-10-31T16:30:00.000Z"),
    ];
    expect(estimateMonthNtd(rows, now, "Asia/Taipei")).toBe(48);
  });

  it("is 0 with no rows", () => {
    expect(estimateMonthNtd([], now, "Asia/Taipei")).toBe(0);
  });
});
