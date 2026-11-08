import { connection } from "next/server";
import { getDb } from "@/server/db/client";
import { currentPreview } from "@/server/previews/previews";

// Polled by the preview banner; the id changing is the signal to re-render the page.
export async function GET(): Promise<Response> {
  await connection();
  return Response.json({ id: currentPreview(getDb())?.id ?? null });
}
