const INHERITED = ["SystemRoot", "windir", "TEMP", "TMP", "PATH"] as const;
/**
 * Passed only with the desktop test hooks (`testHooksEnabled`, ruling R1): the packaged agent
 * spec points the /llm proxy at a mock and pins the clock. The server honours them only with
 * PLANNER_EVAL=1 (src/server/clock.ts, src/server/proxy/llm-proxy.ts).
 */
const TEST_ONLY = [
  "PLANNER_LLM_UPSTREAM",
  "PLANNER_FAKE_NOW",
  "PLANNER_EVAL",
] as const;

/**
 * The complete environment of the server process. Built from an allow-list so
 * no secret (DEEPSEEK_*) or Electron flag (ELECTRON_RUN_AS_NODE) leaks in.
 */
export function serverEnv(o: {
  port: number;
  token: string;
  dbPath: string;
  baseEnv: NodeJS.ProcessEnv;
  /** Bearer token of the /mcp endpoint; the endpoint stays off without it. */
  mcpToken?: string;
  /** Token of the /llm proxy; without it every /llm call is refused. */
  proxyToken?: string;
  /** The desktop test hooks are on (never in what ships): pass the test-only names too. */
  testHooks?: boolean;
}): Record<string, string> {
  const env: Record<string, string> = {
    PORT: String(o.port),
    HOSTNAME: "127.0.0.1",
    NODE_ENV: "production",
    PLANNER_LAUNCH_TOKEN: o.token,
    PLANNER_DB_PATH: o.dbPath,
  };
  if (o.mcpToken !== undefined) env.PLANNER_MCP_TOKEN = o.mcpToken;
  if (o.proxyToken !== undefined) env.PLANNER_PROXY_TOKEN = o.proxyToken;
  const names = o.testHooks ? [...INHERITED, ...TEST_ONLY] : INHERITED;
  for (const key of names) {
    const value = o.baseEnv[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}
