import { workspaceRootSchema } from "../../shared/schema";
import type { Settings } from "../store";
import { parse } from "./errors";

/** Sets the 工作資料夾. Moves nothing on disk. */
export async function setWorkspaceRoot(
  store: Settings,
  root: string,
): Promise<void> {
  const value = parse(workspaceRootSchema, root);
  await store.set((d) => {
    d.settings.workspaceRoot = value;
  });
}
