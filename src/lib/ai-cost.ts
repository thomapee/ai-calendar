import { appTimeZone, utcMsToLocal } from "./time";

export type UsageRow = {
  kind: "capture" | "split" | "agent";
  promptTokens: number | null;
  outputTokens: number | null;
  /** ISO-8601 instant. */
  createdAt: string;
};

/** US$ per 1M tokens (ADR 0001). Cached prompt tokens are priced as input: an upper estimate. */
const PRICE = {
  hydrogen: { input: 1.5, output: 7.5 },
  neon: { input: 3, output: 15 },
} as const;
const NTD_PER_USD = 32;

/** This month's estimated AI spend in whole NT$: capture and split on Hydrogen, the agent on Neon. */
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
    const p = r.kind === "agent" ? PRICE.neon : PRICE.hydrogen;
    usd +=
      ((r.promptTokens ?? 0) * p.input + (r.outputTokens ?? 0) * p.output) /
      1_000_000;
  }
  return Math.round(usd * NTD_PER_USD);
}
