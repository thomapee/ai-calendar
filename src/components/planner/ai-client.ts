import { SAVE_FAILED } from "@/lib/messages";
import type { AiFailure } from "@/server/ai/deepseek";
import type { AiOutcome } from "@/server/ai/outcome";
import type { Draft } from "@/server/planner/drafts";
import type { CaptureRequest } from "@/server/planner/validation";

const FAILED: AiFailure = {
  ok: false,
  code: "unavailable",
  error: SAVE_FAILED,
  retryable: true,
};

/** Posts to an AI Route Handler. Never throws: a server or network error is a retryable failure. */
async function post<T>(url: string, body?: unknown): Promise<AiOutcome<T>> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) return FAILED;
    return (await res.json()) as AiOutcome<T>;
  } catch {
    return FAILED;
  }
}

/** Text or one image to cards; `null` data when nothing actionable was found. */
export function postCapture(
  request: CaptureRequest,
): Promise<AiOutcome<Draft | null>> {
  return post("/api/capture", request);
}

/** Splits an open item into steps, stored as its pending split draft. */
export function postSplit(itemId: string): Promise<AiOutcome<Draft>> {
  return post(`/api/items/${encodeURIComponent(itemId)}/split`);
}
