import { connection } from "next/server";
import { agentStamp } from "@/server/agent/stamp";
import { getDb } from "@/server/db/client";

// Polled by the preview banner; a new stamp means the agent changed what the planner shows.
export async function GET(): Promise<Response> {
  await connection();
  return Response.json(agentStamp(getDb()));
}
