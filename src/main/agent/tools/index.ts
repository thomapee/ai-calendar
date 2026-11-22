import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Disk } from "../../courses";
import type { Store } from "../../store";

export { aiChanges, appTool } from "./define";
export type { AppToolSpec } from "./define";

export type AppToolDeps = {
  store: Store;
  /** Folder names and renames for 課程 and 作業; `disk.defaultRoot` is the default 工作資料夾. */
  disk: Disk;
};

/** The AI's tools over the app's data: reading it and every change through `actions/`. */
export function appTools(deps: AppToolDeps): ToolDefinition[] {
  void deps; // Tasks 2 and 3 add the tools.
  return [];
}
