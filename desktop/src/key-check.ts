import { AGENT_MODEL } from "./gemini/launch";

export const BAD_KEY = "Gemini API 金鑰無效";
export const NO_PAID_CREDIT = "這把金鑰沒有付費額度，AI 代理無法使用";

const ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const TIMEOUT_MS = 10_000;

/**
 * Where the key check goes: Google, or with the desktop test hooks (`testHooksEnabled`, dead in
 * what ships) `PLANNER_KEY_CHECK_URL`, so the packaged specs save a fake key against a mock.
 */
export function keyCheckEndpoint(
  env: NodeJS.ProcessEnv,
  testHooks: boolean,
): string {
  const url = env.PLANNER_KEY_CHECK_URL;
  if (!testHooks || !url || !URL.canParse(url)) return ENDPOINT;
  const { protocol } = new URL(url);
  return protocol === "http:" || protocol === "https:" ? url : ENDPOINT;
}

/**
 * Checks a Gemini API key before it is stored, with one 1-token call to the agent's model
 * (`AGENT_MODEL`, which 丟給 AI uses too). A key Google rejects is refused; a key Google
 * reports without paid credit (402, a `limit: 0` quota) is kept with a warning, since 丟給 AI
 * may still work on it; when Google cannot answer, the key is kept unchecked. Never logs the
 * key or the response.
 */
export async function checkGeminiKey(
  key: string,
  fetchImpl: typeof fetch = fetch,
  endpoint: string = ENDPOINT,
): Promise<{ ok: true; warning?: string } | { ok: false; error: string }> {
  let status: number;
  let body: string;
  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: AGENT_MODEL,
        max_tokens: 1,
        messages: [{ role: "user", content: "hi" }],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    body = res.ok ? "" : (await res.text()).slice(0, 4096);
  } catch {
    return { ok: true };
  }
  // The same rule as src/server/ai/gemini-errors.ts: another 403 (permission, region, model
  // not enabled) says nothing about the key, so it is kept like an unreachable check.
  if (
    status === 401 ||
    ((status === 400 || status === 403) &&
      /API key not valid|API_KEY_INVALID/i.test(body))
  )
    return { ok: false, error: BAD_KEY };
  if (
    status === 402 ||
    (status === 429 &&
      /per day|PerDay|prepayment credits are depleted|limit: 0\b/i.test(body))
  )
    return { ok: true, warning: NO_PAID_CREDIT };
  return { ok: true };
}
