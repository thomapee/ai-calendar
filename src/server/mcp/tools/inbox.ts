import { z } from "zod";
import * as s from "../../db/schema";
import { listInbox as loadInbox } from "../../planner/items";
import type { Tool } from "../protocol";
import { courseQuery, matchingCourses } from "./course";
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
    const q = courseQuery(course);
    const courseIds =
      q === undefined ? null : new Set(matchingCourses(db, q).map((c) => c.id));
    const allBlocks = db.select().from(s.blocks).all();
    const items = loadInbox(db)
      .filter((i) => kind === undefined || i.kind === kind)
      .filter(
        (i) =>
          courseIds === null ||
          (i.courseId !== null && courseIds.has(i.courseId)),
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
