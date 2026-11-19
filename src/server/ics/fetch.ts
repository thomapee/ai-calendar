import { ICS_MAX_BYTES, ICS_TOO_BIG } from "@/lib/calendar";
import { readCapped } from "../http/read-capped";
import { IcsError } from "./parse";

const TIMEOUT_MS = 15_000;
const FAILED = "無法讀取外部行事曆：";
const tooBig = () => new IcsError(`${FAILED}${ICS_TOO_BIG}`);

function failure(error: unknown): IcsError {
  if (error instanceof IcsError) return error;
  // DOMException is not always an Error subclass, so read `name` directly.
  const name = (error as { name?: unknown } | null)?.name;
  return new IcsError(
    name === "TimeoutError" || name === "AbortError"
      ? `${FAILED}連線逾時`
      : `${FAILED}無法連線`,
  );
}

/** Downloads a subscribed calendar. Every failure is an `IcsError` with a Chinese message. */
export async function fetchIcs(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const target = url.replace(/^webcal:/i, "https:");
  if (!/^https?:\/\//i.test(target)) throw new IcsError(`${FAILED}網址不正確`);
  try {
    const res = await fetchImpl(target, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "text/calendar, text/plain;q=0.9, */*;q=0.5" },
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new IcsError(`${FAILED}伺服器回應 ${res.status}`);
    }
    if (Number(res.headers.get("content-length")) > ICS_MAX_BYTES) {
      throw tooBig();
    }
    const text = await readCapped(res, ICS_MAX_BYTES);
    if (text === null) throw tooBig();
    return text;
  } catch (error) {
    throw failure(error);
  }
}
