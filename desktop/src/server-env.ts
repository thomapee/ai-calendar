const INHERITED = ["SystemRoot", "windir", "TEMP", "TMP", "PATH"] as const;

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
  for (const key of INHERITED) {
    const value = o.baseEnv[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}
