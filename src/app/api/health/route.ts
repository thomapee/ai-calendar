import { connection } from "next/server";
import { getDb, MigrationError } from "@/server/db/client";

// Liveness probe for deploy targets, the Playwright webServer readiness check and the desktop
// shell. `connection()` opts out of prerendering so the probe reflects the running server.
// Opening the database here surfaces a failed migration as a 503 the desktop shell can show.
export async function GET(): Promise<Response> {
  await connection();
  try {
    getDb();
  } catch (err) {
    if (err instanceof MigrationError) {
      return Response.json(
        {
          status: "migration_failed",
          dbPath: err.dbPath,
          backupPath: err.backupPath,
          message: err.message,
        },
        { status: 503 },
      );
    }
    throw err;
  }
  return Response.json({ status: "ok" });
}
