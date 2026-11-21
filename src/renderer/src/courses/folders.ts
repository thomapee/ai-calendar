import type { Data } from "../../../shared/types";

const DEFAULT_ROOT = "文件\\AI日曆";
const isAbsolute = (p: string) => /^([A-Za-z]:[\\/]|\\\\|\/)/.test(p);

/** The 工作資料夾 as the student knows it. */
export function displayRoot(data: Readonly<Data>): string {
  return data.settings.workspaceRoot ?? DEFAULT_ROOT;
}

/** A course folder as the student knows it, such as 文件\AI日曆\微積分. */
export function displayCourseFolder(
  data: Readonly<Data>,
  folder: string,
): string {
  return isAbsolute(folder) ? folder : `${displayRoot(data)}\\${folder}`;
}
