import { createHash, timingSafeEqual } from "node:crypto";

export type LaunchRequest = {
  pathname: string;
  host: string | null;
  token: string | null;
};

export type LaunchEnv = { PLANNER_LAUNCH_TOKEN?: string; PORT?: string };

/** Hash both sides so timingSafeEqual never sees a length mismatch. */
function tokensMatch(given: string, expected: string): boolean {
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/**
 * Gate for the packaged desktop server: only the Electron window, which knows
 * the per-launch token and addresses the server by its loopback IP, may reach
 * it. With no token configured (web dev, tests) everything is allowed; an empty token is a
 * misconfiguration and denies everything.
 */
export function checkLaunch(
  req: LaunchRequest,
  env: LaunchEnv,
): "allow" | "deny" {
  const expected = env.PLANNER_LAUNCH_TOKEN;
  if (expected === undefined) return "allow";
  if (expected === "") return "deny";
  if (req.host !== `127.0.0.1:${env.PORT ?? ""}`) return "deny";
  // /mcp is the embedded agent's door: it authenticates with its own bearer
  // token, so only the loopback host is required here.
  if (req.pathname === "/mcp") return "allow";
  // /llm/ is the same for the agent's model and fetch calls: it checks its own
  // proxy token, because dsh sends no launch token.
  if (req.pathname.startsWith("/llm/")) return "allow";
  if (req.token === null || !tokensMatch(req.token, expected)) return "deny";
  return "allow";
}
