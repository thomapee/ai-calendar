import { FAILURES } from "@/server/ai/deepseek";

/**
 * Route Handlers get none of the Origin/Host check Server Actions have, so a
 * cross-site "simple" POST (text/plain, no preflight) could trigger a paid
 * model call. Returns a 403 for such a request, or null when it may proceed.
 */
export function refuseCrossSite(request: Request): Response | null {
  const h = request.headers;
  const fetchSite = h.get("sec-fetch-site");
  const origin = h.get("origin");
  const json = (h.get("content-type") ?? "").startsWith("application/json");
  let sameHost = true;
  if (origin !== null) {
    try {
      sameHost = new URL(origin).host === h.get("host");
    } catch {
      sameHost = false;
    }
  }
  if (json && (fetchSite === null || fetchSite === "same-origin") && sameHost) {
    return null;
  }
  return Response.json(FAILURES.invalid_input, { status: 403 });
}
