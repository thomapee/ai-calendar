import { useCallback, useState } from "react";
import type { Result } from "../../../shared/api";

/** Awaits a call and hands a failure's message to `onError`; resolves to whether it worked. */
export async function report(
  call: Promise<Result<unknown>>,
  onError: (message: string) => void,
): Promise<boolean> {
  const r = await call;
  if (!r.ok) onError(r.error);
  return r.ok;
}

/**
 * An error shown in place (設定, the AI panel) rather than as a toast: a failed call shows its
 * message, the next call that works clears it. `run` resolves to whether the call worked.
 */
export function useInlineError(initial: string | null = null) {
  const [error, setError] = useState(initial);
  const run = useCallback(async (call: Promise<Result<unknown>>) => {
    const r = await call;
    setError(r.ok ? null : r.error);
    return r.ok;
  }, []);
  return { error, setError, run };
}
