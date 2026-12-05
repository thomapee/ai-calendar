import { ActionError, STOPPED } from "../actions";

/**
 * Runs `fn` on every item, at most `limit` at a time, and resolves to the results in item order.
 * After a failure no new item starts; it rejects with the first error once the running ones end.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i]!);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  const settled = await Promise.allSettled(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  const failure = settled.find((s) => s.status === "rejected");
  if (failure) throw failure.reason;
  return results;
}

type Run<T> = { result: Promise<T>; stop: AbortController; waiting: number };

/**
 * Runs shared by key: asking for a key already running waits on that run instead of starting a
 * second. Each caller's signal stops only its own wait (已停止); the run itself is stopped once
 * every caller has stopped, and never while a caller without a signal waits.
 */
export function sharedRuns<T>(): (
  key: string,
  start: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
) => Promise<T> {
  const runs = new Map<string, Run<T>>();
  return (key, start, signal) => {
    if (signal?.aborted) return Promise.reject(new ActionError(STOPPED));
    let run = runs.get(key);
    if (!run) {
      const stop = new AbortController();
      const r: Run<T> = { result: start(stop.signal), stop, waiting: 0 };
      const forget = () => {
        if (runs.get(key) === r) runs.delete(key);
      };
      r.result.then(forget, forget);
      runs.set(key, r);
      run = r;
    }
    run.waiting++;
    if (!signal) return run.result;
    const r = run;
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        reject(new ActionError(STOPPED));
        if (--r.waiting > 0) return;
        if (runs.get(key) === r) runs.delete(key);
        r.stop.abort();
      };
      signal.addEventListener("abort", onAbort, { once: true });
      r.result
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", onAbort));
    });
  };
}
