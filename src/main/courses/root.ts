/** The default 工作資料夾 name in 文件; the dev build keeps its own so it never mixes with the installed app's. */
export function defaultRootName(packaged: boolean): string {
  return packaged ? "AI日曆" : "AI日曆-dev";
}
