/** Delay before restart attempt `attempt` (1-based): 1s, 3s, 9s. Callers stop after 3. */
export function backoffMs(attempt: number): number {
  return 1000 * 3 ** (attempt - 1);
}

/** Polls `GET {url}/api/health` until it answers 200 or `timeoutMs` elapses. */
export async function waitForHealth(opts: {
  url: string;
  token: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
  intervalMs?: number;
}): Promise<boolean> {
  const deadline = Date.now() + opts.timeoutMs;
  const interval = opts.intervalMs ?? 250;
  for (;;) {
    try {
      const res = await opts.fetchImpl(`${opts.url}/api/health`, {
        headers: { "x-planner-token": opts.token },
      });
      if (res.status === 200) return true;
    } catch {
      // not listening yet
    }
    if (Date.now() + interval >= deadline) return false;
    await new Promise((r) => setTimeout(r, interval));
  }
}
