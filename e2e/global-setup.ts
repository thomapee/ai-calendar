import { startMockDeepseek } from "./mock-deepseek";

export default async function globalSetup() {
  const mock = await startMockDeepseek();
  // The dev server compiles a route on first request. Compile them now so a
  // spec never clicks a form before it has hydrated.
  const base = "http://localhost:3100";
  for (const path of ["/settings", "/", "/api/export"]) {
    const res = await fetch(base + path, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`Warm-up of ${path} failed: ${res.status}`);
  }
  return () => new Promise<void>((resolve) => mock.close(() => resolve()));
}
