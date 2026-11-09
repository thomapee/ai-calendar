import { timingSafeEqual } from "node:crypto";
import { appTimeZone } from "@/lib/time";
import { serverNow } from "@/server/clock";
import { getDb } from "@/server/db/client";
import { readCapped } from "@/server/http/read-capped";
import { handleMcp, PARSE_ERROR, rpcError } from "@/server/mcp/protocol";
import { tools } from "@/server/mcp/tools";
import { notifyShell } from "@/server/shell-notify";

const MAX_BODY_BYTES = 256 * 1024;

/** Length-safe constant-time comparison. */
function bearerMatches(header: string | null, expected: string): boolean {
  const given = Buffer.from(header?.match(/^bearer (.+)$/i)?.[1] ?? "");
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

// Stateless JSON-RPC over HTTP POST (no SSE stream, no session). The agent
// reaches it with a per-launch bearer token; without PLANNER_MCP_TOKEN the
// endpoint does not exist.
async function handle(request: Request): Promise<Response> {
  const token = process.env.PLANNER_MCP_TOKEN;
  if (!token) return new Response(null, { status: 404 });
  if (request.method === "GET")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (!bearerMatches(request.headers.get("authorization"), token))
    return new Response(null, {
      status: 401,
      headers: { "WWW-Authenticate": "Bearer" },
    });
  if (request.method === "DELETE") return new Response(null, { status: 200 });

  // A missing or non-numeric Content-Length is "unknown"; the stream is
  // counted either way, because the header can be absent or understated.
  const declared = Number(request.headers.get("content-length"));
  if (declared > MAX_BODY_BYTES) return new Response(null, { status: 413 });
  const text = await readCapped(request, MAX_BODY_BYTES);
  if (text === null) return new Response(null, { status: 413 });

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json(rpcError(null, PARSE_ERROR, "Parse error"));
  }
  const response = handleMcp(body, {
    db: getDb(),
    tz: appTimeZone(),
    now: serverNow(),
    tools,
  });
  if (response === null) return new Response(null, { status: 202 });
  // The desktop shell's agent supervisor counts this as "the planner tools loaded".
  if (
    typeof body === "object" &&
    body !== null &&
    (body as { method?: unknown }).method === "tools/list" &&
    "result" in response
  )
    notifyShell({ type: "mcp-tools-listed" });
  return Response.json(response);
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
