import { createHash } from "node:crypto";
import { desc, eq, max } from "drizzle-orm";
import type { Db } from "../db/client";
import { drafts, previews, steps } from "../db/schema";

/**
 * What the planner window polls to notice the agent's writes (a new preview, a new draft, a
 * step status change). `stamp` changes whenever one of them does and is stable otherwise.
 */
export function agentStamp(db: Db): {
  previewId: string | null;
  stamp: string;
} {
  const preview = db
    .select({ id: previews.id })
    .from(previews)
    .where(eq(previews.status, "pending"))
    .orderBy(desc(previews.createdAt), desc(previews.id))
    .get();
  const draft = db
    .select({ id: drafts.id, createdAt: drafts.createdAt })
    .from(drafts)
    .where(eq(drafts.status, "pending"))
    .orderBy(desc(drafts.createdAt), desc(drafts.id))
    .get();
  const step = db
    .select({ at: max(steps.updatedAt) })
    .from(steps)
    .get();
  const previewId = preview?.id ?? null;
  const parts = [
    previewId,
    draft?.createdAt ?? null,
    draft?.id ?? null,
    step?.at ?? null,
  ];
  const stamp = createHash("sha256")
    .update(JSON.stringify(parts))
    .digest("hex")
    .slice(0, 16);
  return { previewId, stamp };
}
