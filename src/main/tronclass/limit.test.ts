import { sharedRuns } from "./limit";

function deferred() {
  let resolve!: (v: string) => void;
  const promise = new Promise<string>((r) => (resolve = r));
  return { promise, resolve };
}

test("a caller who stops leaves the run going for the others", async () => {
  const shared = sharedRuns<string>();
  const job = deferred();
  let stopSignal: AbortSignal | undefined;
  let starts = 0;
  const start = (s: AbortSignal) => {
    starts++;
    stopSignal = s;
    return job.promise;
  };
  const first = new AbortController();
  const second = new AbortController();
  const a = shared("k", start, first.signal);
  const b = shared("k", start, second.signal);
  first.abort();
  await expect(a).rejects.toThrow("已停止");
  expect(stopSignal!.aborted).toBe(false);
  job.resolve("done");
  await expect(b).resolves.toBe("done");
  expect(starts).toBe(1);
});

test("the run stops once every caller has stopped, and the key starts afresh", async () => {
  const shared = sharedRuns<string>();
  const signals: AbortSignal[] = [];
  const start = (s: AbortSignal) => {
    signals.push(s);
    return new Promise<string>(() => undefined);
  };
  const only = new AbortController();
  const a = shared("k", start, only.signal);
  only.abort();
  await expect(a).rejects.toThrow("已停止");
  expect(signals[0]!.aborted).toBe(true);
  void shared("k", start);
  expect(signals).toHaveLength(2);
});
