"use server";

import { z } from "zod";
import { BAD_INPUT } from "@/lib/messages";
import { getDb } from "@/server/db/client";
import { ackAgentNotice } from "@/server/planner/settings";
import { runAction } from "./run";

/** The student read the AI 代理 privacy notice: only the literal `true` is accepted. */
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
