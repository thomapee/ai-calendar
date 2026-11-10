"use server";

import { z } from "zod";
import { getDb } from "@/server/db/client";
import { ackAgentNotice } from "@/server/planner/settings";
import { runAction } from "./run";

const BAD_INPUT = "輸入無效";

/** The student read the 隨時問 privacy notice: only the literal `true` is accepted. */
export async function acknowledgeAgentNotice(input: unknown) {
  return runAction(
    z.literal(true, { error: BAD_INPUT }),
    input,
    () => {
      ackAgentNotice(getDb(), Date.now());
      return { ok: true as const, data: undefined };
    },
    ["/agent"],
  );
}
