import { connection } from "next/server";
import { getDb } from "@/server/db/client";
import { getDraft } from "@/server/planner/drafts";
import { idInput } from "@/server/planner/validation";

// Serves a pending draft's screenshot for its 原文 panel, so the planner page
// does not carry the image as base64. Text sources are sent with the page.
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/drafts/[id]/source">,
): Promise<Response> {
  await connection();
  const id = idInput.safeParse((await ctx.params).id);
  const draft = id.success ? getDraft(getDb(), id.data) : null;
  const source =
    draft?.status === "pending" && draft.kind === "item" ? draft.source : null;
  if (source === null || !("image" in source)) {
    return new Response(null, { status: 404 });
  }
  return new Response(
    new Uint8Array(Buffer.from(source.image.base64, "base64")),
    {
      headers: {
        "Content-Type": source.image.mediaType,
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
