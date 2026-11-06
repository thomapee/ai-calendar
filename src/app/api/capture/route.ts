import { runActionAsync } from "@/app/actions/run";
import { appTimeZone } from "@/lib/time";
import { captureToDraft } from "@/server/ai/capture-drafts";
import { asAiFailure } from "@/server/ai/outcome";
import { getDb } from "@/server/db/client";
import { refuseCrossSite } from "@/server/http/same-origin";
import { captureRequest } from "@/server/planner/validation";

// A Route Handler, not a Server Action: the client dispatches actions one at a
// time, so a 1-45 s model call here would hold up every other planner write.
export async function POST(request: Request): Promise<Response> {
  const refused = refuseCrossSite(request);
  if (refused) return refused;
  const body: unknown = await request.json().catch(() => undefined);
  return Response.json(
    asAiFailure(
      await runActionAsync(
        captureRequest,
        body,
        (v) =>
          captureToDraft(getDb(), v, { now: Date.now(), tz: appTimeZone() }),
        ["/", "/settings"],
      ),
    ),
  );
}
