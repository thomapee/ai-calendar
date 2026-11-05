import { connection } from "next/server";
import { appTimeZone } from "@/lib/time";
import { getDb } from "@/server/db/client";
import { collectExport } from "@/server/ics/export";
import { buildIcs } from "@/server/ics/write";

// Downloads the plan as an .ics file. `connection()` keeps it dynamic: it reads live data.
export async function GET(): Promise<Response> {
  await connection();
  const now = Date.now();
  const body = buildIcs(collectExport(getDb(), appTimeZone(), now), now);
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="study-planner.ics"',
    },
  });
}
