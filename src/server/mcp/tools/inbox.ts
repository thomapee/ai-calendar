import { z } from "zod";
import * as s from "../../db/schema";
import { listInbox as loadInbox } from "../../planner/items";
import type { Tool } from "../protocol";
import { itemView } from "./item-view";

const input = z.object({
  course: z.string({ error: "course 需為文字" }).optional(),
  kind: z
    .enum(["assignment", "exam", "other"], {
      error: "kind 需為 assignment、exam 或 other",
    })
    .optional(),
});

export const listInbox: Tool<z.infer<typeof input>> = {
  name: "list_inbox",
  description:
    "List the student's open items (assignments, exams, other) with their steps, deadline, estimate and how many minutes are already planned. Optionally filter by course (id or name) and by kind.",
  input,
  run(db, { course, kind }, { tz }) {
    const q = course?.toLowerCase();
    const codes = new Map(
      db
        .select({ id: s.courses.id, code: s.courses.code })
        .from(s.courses)
        .all()
        .map((c) => [c.id, c.code?.toLowerCase() ?? null]),
    );
    const allBlocks = db.select().from(s.blocks).all();
    const items = loadInbox(db)
      .filter((i) => kind === undefined || i.kind === kind)
      .filter(
        (i) =>
          q === undefined ||
          (i.courseId !== null &&
            (i.courseId === course ||
              (i.courseName?.toLowerCase().includes(q) ?? false) ||
              codes.get(i.courseId) === q)),
      );
    return {
      items: items.map((i) =>
        itemView(
          i,
          i.courseId === null || i.courseName === null
            ? null
            : { id: i.courseId, name: i.courseName },
          i.steps,
          allBlocks.filter((b) => b.itemId === i.id),
          tz,
        ),
      ),
    };
  },
};
