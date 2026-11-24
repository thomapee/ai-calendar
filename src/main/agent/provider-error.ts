/**
 * What a failed model call says about itself. Pi keeps a provider error only as text, but that
 * text carries the HTTP status (`400: {…}`, `401 {…}`) and, for Google, its JSON error body
 * (`{"error":{"code":403,"status":"PERMISSION_DENIED","details":[{"reason":…}]}}`). These are read
 * as data, never matched as wording.
 */
export type ProviderError = {
  /** The HTTP status, or null for a failure without one (no network, a blocked reply). */
  status: number | null;
  /** Google's error status, such as `PERMISSION_DENIED`. */
  googleStatus: string | null;
  /** Google's `ErrorInfo` reasons, such as `API_KEY_INVALID`. */
  reasons: string[];
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The `error` object of the JSON body inside `text`, if it has one. */
function googleBody(text: string): Obj | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return isObj(parsed) && isObj(parsed.error) ? parsed.error : null;
  } catch {
    return null;
  }
}

export function readProviderError(text: string): ProviderError {
  const body = googleBody(text);
  const code = typeof body?.code === "number" ? body.code : null;
  const leading = /^\s*(\d{3})\b/.exec(text)?.[1];
  const details = Array.isArray(body?.details) ? body.details : [];
  return {
    status: code ?? (leading ? Number(leading) : null),
    googleStatus: typeof body?.status === "string" ? body.status : null,
    reasons: details.flatMap((d) =>
      isObj(d) && typeof d.reason === "string" ? [d.reason] : [],
    ),
  };
}

/** Whether the key itself was refused (wrong, expired or revoked). */
export const isBadKey = (e: ProviderError): boolean =>
  e.status === 401 ||
  e.googleStatus === "UNAUTHENTICATED" ||
  e.reasons.includes("API_KEY_INVALID") ||
  e.reasons.includes("API_KEY_EXPIRED");
