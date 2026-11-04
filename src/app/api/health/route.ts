import { connection } from "next/server";

// Liveness probe for deploy targets and the Playwright webServer readiness check.
// `connection()` opts out of prerendering so the probe reflects the running server.
export async function GET(): Promise<Response> {
  await connection();
  return Response.json({ status: "ok" });
}
