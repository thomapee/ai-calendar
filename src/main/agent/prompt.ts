import path from "node:path";
import type { AiSettings, Data } from "../../shared/types";
import { courseDir, workspaceRoot } from "../courses";

/** The default system prompt; the student can replace it in 設定 → AI. */
export const DEFAULT_SYSTEM_PROMPT = `你是 AI日曆 裡的助理，幫彰師大學生完成課業；用繁體中文、台灣用語回答。
- 每門課的資料夾裡，教材 只能讀，作業\\<作業>\\附件 放作業說明，作業\\<作業>\\產出 放完成的成果。
- 指令一律用 PowerShell。作業成果要實際做出來，存成檔案。
- 日曆和作業直接用工具改好。改動可以復原，所以不用先問。
- 訊息開頭的 <context> 是系統附上的，「這份作業」「這段時間」指的就是它。`;

const PYTHON =
  "python 是內建的 Python 3.15，已裝 python-docx、python-pptx、openpyxl、pymupdf、pandas、matplotlib、pillow，不能再安裝其他套件。";

const TRONCLASS = "已連接 TronClass：作業做完就繳交。";

/**
 * The prompt Pi gets: the student's own or the default, then what the system knows: the
 * bundled Python when there is one, TronClass when connected, and the 工作資料夾.
 */
export function systemPrompt(
  settings: AiSettings,
  root: string,
  hasPython: boolean,
  hasTronClass: boolean,
): string {
  return [
    settings.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
    hasPython ? PYTHON : "",
    hasTronClass ? TRONCLASS : "",
    `工作資料夾：${root}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Every course's 教材 folder, as absolute paths. */
export function materialDirs(
  data: Readonly<Data>,
  defaultRoot: string,
): string[] {
  const root = workspaceRoot(data, defaultRoot);
  return data.courses.map((c) => path.join(courseDir(root, c), "教材"));
}
