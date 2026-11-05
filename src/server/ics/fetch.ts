import { ICS_MAX_BYTES, ICS_TOO_BIG } from "@/lib/calendar";
import { IcsError } from "./parse";

const TIMEOUT_MS = 15_000;
const FAILED = "無法讀取行事曆：";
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

/** Reads the body as UTF-8 text, giving up as soon as it exceeds the cap. */
async function readCapped(res: Response): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (declared > ICS_MAX_BYTES) throw tooBig();
  if (!res.body) {
    const text = await res.text();
    if (new TextEncoder().encode(text).length > ICS_MAX_BYTES) throw tooBig();
    return text;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > ICS_MAX_BYTES) {
      await reader.cancel();
      throw tooBig();
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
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
    return await readCapped(res);
  } catch (error) {
    throw failure(error);
  }
}
