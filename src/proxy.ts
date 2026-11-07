import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { checkLaunch } from "@/server/http/launch-gate";

export function proxy(request: NextRequest) {
  const verdict = checkLaunch(
    {
      pathname: request.nextUrl.pathname,
      host: request.headers.get("host"),
      token: request.headers.get("x-planner-token"),
    },
    {
      PLANNER_LAUNCH_TOKEN: process.env.PLANNER_LAUNCH_TOKEN,
      PORT: process.env.PORT,
    },
  );
  if (verdict === "deny") return new Response(null, { status: 403 });
  return NextResponse.next();
}
