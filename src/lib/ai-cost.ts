import { appTimeZone, utcMsToLocal } from "./time";

export type UsageRow = {
  kind: "capture" | "split" | "agent";
  promptTokens: number | null;
  outputTokens: number | null;
  /** ISO-8601 instant. */
  createdAt: string;
};

/**
 * US$ per 1M tokens for `gemini-4-hydrogen` (ADR 0001), the one model for capture, split and
 * the agent. Cached prompt tokens are priced as input: an upper estimate.
 */
const PRICE = { input: 1.5, output: 7.5 } as const;
const NTD_PER_USD = 32;

/** This month's estimated AI spend in whole NT$, every kind on Hydrogen. */
export function estimateMonthNtd(
  rows: UsageRow[],
  now: number,
  tz: string = appTimeZone(),
): number {
  const month = utcMsToLocal(now, tz).date.slice(0, 7);
  let usd = 0;
  for (const r of rows) {
    const at = Date.parse(r.createdAt);
    if (Number.isNaN(at) || utcMsToLocal(at, tz).date.slice(0, 7) !== month)
      continue;
    usd +=
      ((r.promptTokens ?? 0) * PRICE.input +
        (r.outputTokens ?? 0) * PRICE.output) /
      1_000_000;
  }
  return Math.round(usd * NTD_PER_USD);
}
