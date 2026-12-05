import { fileURLToPath } from "node:url";
import { STOPPED } from "../actions";

/**
 * `promise`, or a rejection as soon as `signal` aborts (已停止, the student pressed 停止) or `ms`
 * pass (`timeoutMessage`). Built on `AbortSignal.timeout` and `AbortSignal.any`.
 */
export function settleWithin<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(ms);
  const either = signal ? AbortSignal.any([signal, timeout]) : timeout;
  return new Promise<T>((resolve, reject) => {
    const stop = () =>
      reject(new Error(signal?.aborted ? STOPPED : timeoutMessage));
    if (either.aborted) return stop();
    either.addEventListener("abort", stop, { once: true });
    promise.then(
      (v) => {
        either.removeEventListener("abort", stop);
        resolve(v);
      },
      (e: unknown) => {
        either.removeEventListener("abort", stop);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/**
 * Whether the PDF window may load `url`: inline data, and a local file `allowFile` accepts.
 * Nothing from the web, so a page cannot send what it holds anywhere.
 */
export function pdfRequestAllowed(
  url: string,
  allowFile: (file: string) => boolean,
): boolean {
  if (url.startsWith("data:")) return true;
  if (!url.startsWith("file:")) return false;
  try {
    const file = fileURLToPath(url);
    // file://host/… is a network share: never fetched.
    return !/^[\\/]{2}/.test(file) && allowFile(file);
  } catch {
    return false;
  }
}
