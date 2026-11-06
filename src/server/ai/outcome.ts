import { SAVE_FAILED } from "@/lib/messages";
import type { AiFailure } from "./deepseek";

/** What an AI call returns to the client: its data, or a failure the UI can read. */
export type AiOutcome<T> = { ok: true; data: T } | AiFailure;

/** Failures from `run*` carry no `code`; give them one so the UI can always read it. */
export function asAiFailure<T>(
  r: AiOutcome<T> | { ok: false; error: string },
): AiOutcome<T> {
  if (r.ok || "code" in r) return r;
  return r.error === SAVE_FAILED
    ? { ok: false, code: "unavailable", error: r.error, retryable: true }
    : { ok: false, code: "invalid_input", error: r.error, retryable: false };
}
