import { runActionAsync } from "@/app/actions/run";
import { appTimeZone } from "@/lib/time";
import { asAiFailure } from "@/server/ai/outcome";
import { splitItem } from "@/server/ai/split";
import { getDb } from "@/server/db/client";
import { refuseCrossSite } from "@/server/http/same-origin";
import { idInput } from "@/server/planner/validation";

// A Route Handler for the same reason as POST /api/capture: the model call must
// not wait in, or hold up, the client's Server Action queue.
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/items/[id]/split">,
): Promise<Response> {
  const refused = refuseCrossSite(request);
  if (refused) return refused;
  const { id } = await ctx.params;
  return Response.json(
    asAiFailure(
      await runActionAsync(
        idInput,
        id,
        (v) => splitItem(getDb(), v, { now: Date.now(), tz: appTimeZone() }),
        ["/"],
      ),
    ),
  );
}
