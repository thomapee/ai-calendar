import { ulid } from "ulid";
import { getApiKey } from "@/server/ai/api-key";
import { getDb } from "@/server/db/client";
import { aiUsage } from "@/server/db/schema";
import {
  forwardLlm,
  resolveUpstream,
  type AgentUsage,
} from "@/server/proxy/llm-proxy";

function logUsage(u: AgentUsage): void {
  getDb()
    .insert(aiUsage)
    .values({
      id: ulid(),
      kind: "agent",
      promptTokens: u.promptTokens,
      cacheHitTokens: u.cacheHitTokens,
      outputTokens: u.outputTokens,
      latencyMs: u.latencyMs,
      attempts: 1,
      error: u.error,
      createdAt: new Date().toISOString(),
    })
    .run();
}

// The embedded agent's door to the model and web tools. All logic is in forwardLlm; this only
// supplies the per-launch token, the real key and the upstream.
async function handle(
  request: Request,
  ctx: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await ctx.params;
  return forwardLlm(request, path, {
    proxyToken: process.env.PLANNER_PROXY_TOKEN,
    apiKey: getApiKey(),
    upstream: resolveUpstream(),
    fetchImpl: fetch,
    logUsage,
  });
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
