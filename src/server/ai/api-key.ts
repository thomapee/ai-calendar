/**
 * The DeepSeek key for this process. The desktop shell hands it to the server
 * over the utility-process port (see desktop/server-entry.cjs), which stores it
 * on `globalThis`; `DEEPSEEK_API_KEY` stays the fallback for web dev, tests and eval.
 */
export function getApiKey(env: NodeJS.ProcessEnv = process.env): string {
  const runtime = (globalThis as Record<symbol, unknown>)[
    Symbol.for("planner.apiKey")
  ];
  if (typeof runtime === "string" && runtime.trim() !== "") {
    return runtime.trim();
  }
  return (env.DEEPSEEK_API_KEY ?? "").trim();
}
