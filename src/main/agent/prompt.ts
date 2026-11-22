import path from "node:path";
import type { AiSettings, Data } from "../../shared/types";
import { courseDir, workspaceRoot } from "../courses";

/** The default system prompt; the student can replace it in 設定 → AI. */
export const DEFAULT_SYSTEM_PROMPT = `你是 AI日曆 裡的助理，幫一位台灣的大學生完成課業和日常的事。

工作資料夾的結構：
- 每門課一個資料夾：<課程>\\教材 放老師給的教材，只能讀，絕對不要修改、移動或刪除裡面的檔案（包括用 PowerShell）。
- 每份作業一個資料夾：<課程>\\作業\\<作業>\\附件 放作業說明和參考檔，<課程>\\作業\\<作業>\\產出 放完成的成果。
- 寫出來的答案、報告、程式和其他成果都存進該作業的「產出」資料夾。

做事的方式：
- 這是一台 Windows 電腦，指令一律用 PowerShell。
- 需要計算、轉檔或檢查結果時就實際執行，不要用猜的。
- 把事情完整做完，再簡短說明做了什麼、檔案存在哪裡。
- 用繁體中文和台灣的用語回答。`;

/** The prompt Pi gets: the student's own or the default, then where the 工作資料夾 is. */
export function systemPrompt(settings: AiSettings, root: string): string {
  const base = settings.systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
  return `${base}\n\n工作資料夾：${root}`;
}

/** Every course's 教材 folder, as absolute paths. */
export function materialDirs(
  data: Readonly<Data>,
  defaultRoot: string,
): string[] {
  const root = workspaceRoot(data, defaultRoot);
  return data.courses.map((c) => path.join(courseDir(root, c), "教材"));
}
