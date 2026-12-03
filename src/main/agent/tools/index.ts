import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Disk } from "../../courses";
import type { Store } from "../../store";
import { changeTools } from "./change";
import { readTools } from "./read";

export { aiChanges, appTool, brief } from "./define";
export type { AppToolSpec } from "./define";
export { documentTools, withDocuments } from "./document";
export type { DocumentDeps } from "./document";
export { pdfTools } from "./pdf";
export type { PdfDeps } from "./pdf";
export { tronclassTools } from "./tronclass";
export type { TronClassToolDeps } from "./tronclass";

export type AppToolDeps = {
  store: Store;
  /** Folder names and renames for 課程 and 作業; `disk.defaultRoot` is the default 工作資料夾. */
  disk: Disk;
};

/** The AI's tools over the app's data: reading it and every change through `actions/`. */
export function appTools(deps: AppToolDeps): ToolDefinition[] {
  return [...readTools(deps), ...changeTools(deps)];
}
