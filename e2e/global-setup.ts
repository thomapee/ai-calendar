import { rmSync } from "node:fs";

/** Every run starts from an empty database, never the developer's real one. */
export default async function globalSetup() {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    rmSync(`.data/e2e.db${suffix}`, { force: true });
  }
  // The dev server compiles a route on first request. Compile them now so a
  // spec never clicks a form before it has hydrated.
  const base = "http://localhost:3100";
  for (const path of ["/settings", "/", "/api/export"]) {
    const res = await fetch(base + path, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`Warm-up of ${path} failed: ${res.status}`);
  }
}
