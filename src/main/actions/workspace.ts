import { workspaceRootSchema } from "../../shared/schema";
import type { Changes } from "../store";
import { parse } from "./errors";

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
