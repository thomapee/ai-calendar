import {
  idSchema,
  relinkInputSchema,
  workspaceRootSchema,
} from "../../shared/schema";
import type { Changes } from "../store";
import { findAssignment } from "./assignments";
import { findCourse } from "./courses";
import { parse } from "./errors";

/** Points a 課程 or 作業 at a folder the student picked (重新指定). */
export async function relinkFolder(
  store: Changes,
  kind: "課程" | "作業",
  id: string,
  absolutePath: string,
): Promise<void> {
  parse(idSchema, id);
  const value = parse(relinkInputSchema, { kind, path: absolutePath });
  await store.change(
    (name: string) => `重新指定資料夾：${name}`,
    (d) => {
      if (value.kind === "課程") {
        const course = findCourse(d, id);
        course.folder = value.path;
        return course.name;
      }
      const a = findAssignment(d, id);
      a.folder = value.path;
      return a.title;
    },
  );
}

/** Sets the 工作資料夾; null is the default. Moves nothing on disk. */
export async function setWorkspaceRoot(
  store: Changes,
  root: string | null,
): Promise<void> {
  const value = parse(workspaceRootSchema, root);
  await store.change("修改工作資料夾", (d) => {
    d.settings.workspaceRoot = value;
  });
}
