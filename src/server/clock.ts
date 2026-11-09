/**
 * The server's "now". `PLANNER_FAKE_NOW` (ISO-8601 with offset) pins it for the G0 evaluation
 * (`eval/agent`), whose seed has a fixed date. It is honoured only outside production or with
 * `PLANNER_EVAL=1`. The packaged app sets `NODE_ENV=production` and cannot pass either variable:
 * the server's environment is built from the allow-list in `desktop/src/server-env.ts`.
 * Only `/mcp` reads this clock; the UI and preview apply use `Date.now()`.
 */
export function serverNow(
  env: NodeJS.ProcessEnv = process.env,
  realNow: () => number = Date.now,
): number {
  const fake = env.PLANNER_FAKE_NOW;
  const allowed = env.NODE_ENV !== "production" || env.PLANNER_EVAL === "1";
  if (!fake || !allowed) return realNow();
  const at = Date.parse(fake);
  if (Number.isNaN(at))
    throw new Error(`PLANNER_FAKE_NOW is not an ISO-8601 time: ${fake}`);
  return at;
}
