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
}): Record<string, string> {
  const env: Record<string, string> = {
    PORT: String(o.port),
    HOSTNAME: "127.0.0.1",
    NODE_ENV: "production",
    PLANNER_LAUNCH_TOKEN: o.token,
    PLANNER_DB_PATH: o.dbPath,
  };
  for (const key of INHERITED) {
    const value = o.baseEnv[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

/** An empty launch token would make the server's gate fail open, so refuse it. */
export function assertLaunchToken(token: unknown): asserts token is string {
  if (typeof token !== "string" || token.length === 0) {
    throw new Error("Launch token must be a non-empty string.");
  }
}
