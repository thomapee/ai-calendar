// Electron-free checks for the AI 代理 IPC (`planner:agent:*`) and its snapshot push.

/** Longest prompt the composer sends or 交給 AI 代理 fills in. */
export const MAX_PROMPT_LENGTH = 8000;
const MAX_ASK_ID = 64;

/** The prompt from the renderer, or null unless it is a non-blank string ≤ 8,000. */
export function checkPrompt(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.trim() === "" || raw.length > MAX_PROMPT_LENGTH) return null;
  return raw;
}

/** An ask card's answer from the renderer, or null unless `{askId: string ≤ 64; allow: boolean}`. */
export function parseAnswer(
  raw: unknown,
): { askId: string; allow: boolean } | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return null;
  const { askId, allow } = raw as { askId?: unknown; allow?: unknown };
  if (typeof askId !== "string" || askId === "" || askId.length > MAX_ASK_ID)
    return null;
  if (typeof allow !== "boolean") return null;
  return { askId, allow };
}

/**
 * Calls `push` at most once per `ms`, on the trailing edge, with the newest value: a streamed
 * reply re-renders the chat ten times a second at most.
 */
export function throttle<T>(
  push: (value: T) => void,
  ms = 100,
): (value: T) => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest: T;
  return (value: T) => {
    latest = value;
    timer ??= setTimeout(() => {
      timer = null;
      push(latest);
    }, ms);
  };
}
