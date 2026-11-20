import type { AiErrorCode } from "./client";

export type GeminiErrorClass = {
  code: AiErrorCode;
  /** Worth another attempt within this call. */
  retry: boolean;
  /** Overrides the code's default `retryable` for the caller. */
  retryable?: boolean;
  /** Google's suggested wait before the next attempt, capped at 10 s. */
  retryAfterMs?: number;
};

const MAX_RETRY_AFTER_MS = 10_000;
/** What Gemini says, in its message or its `reason`, when the key itself is wrong. */
const BAD_KEY_BODY = /API key not valid|API_KEY_INVALID/i;

/**
 * Maps a failed Gemini response to an error code by reading the body, because
 * Gemini answers a bad key with 400 and a used-up quota with 429 or 402. Matches
 * the raw text, so the array and object error shapes both work, and a body that
 * is not JSON falls back to the status.
 */
export function classifyGeminiError(
  status: number,
  body: string,
  hasImage: boolean,
): GeminiErrorClass {
  // Other 403s (PERMISSION_DENIED, region or model not enabled) are not the key's fault.
  if (
    status === 401 ||
    ((status === 400 || status === 403) && BAD_KEY_BODY.test(body))
  )
    return { code: "bad_key", retry: false };
  if (
    status === 402 ||
    /per day|PerDay|prepayment credits are depleted|limit: 0\b/i.test(body)
  )
    return { code: "no_credit", retry: false };
  if (status === 429) {
    const hint = /retry in ([\d.]+)s/i.exec(body);
    const ms = hint ? Math.round(Number(hint[1]) * 1000) : NaN;
    return Number.isFinite(ms)
      ? {
          code: "unavailable",
          retry: true,
          retryAfterMs: Math.min(ms, MAX_RETRY_AFTER_MS),
        }
      : { code: "unavailable", retry: true };
  }
  if (status === 400 && hasImage && /image|base64/i.test(body))
    return { code: "bad_image", retry: false };
  if (status >= 500) return { code: "unavailable", retry: true };
  return { code: "unavailable", retry: false, retryable: false };
}
