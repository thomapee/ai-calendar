import { randomUUID } from "node:crypto";

export type DshRpc = (method: string, payload: unknown) => Promise<unknown>;

const RPC_TIMEOUT_MS = 10_000;

/**
 * Opens a session on dsh's web RPC from its authenticated URL (`/connect?token=…` sets the
 * session cookie) and returns a caller for `POST /api/<method>`.
 */
export async function connectDsh(
  webUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DshRpc> {
  const u = new URL(webUrl);
  const base = u.origin;
  const token = u.searchParams.get("token") ?? "";
  const res = await fetchImpl(
    `${base}/connect?token=${encodeURIComponent(token)}&interactions=none`,
    { redirect: "manual", signal: AbortSignal.timeout(RPC_TIMEOUT_MS) },
  );
  if (res.status !== 302) throw new Error(`connect failed: HTTP ${res.status}`);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return async (method, payload) => {
    const r = await fetchImpl(`${base}/api/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: base },
      body: JSON.stringify({
        type: "client-request",
        rpcId: randomUUID(),
        method,
        payload,
      }),
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`${method}: HTTP ${r.status}`);
    const { result } = JSON.parse(text) as {
      result: { ok: boolean; value?: unknown; error?: unknown };
    };
    if (!result.ok)
      throw new Error(`${method}: ${JSON.stringify(result.error)}`);
    return result.value;
  };
}
