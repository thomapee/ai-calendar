import path from "node:path";
import type { AiSettings, Data } from "../../shared/types";
import { courseDir, workspaceRoot } from "../courses";

/**
 * The default system prompt; the student can replace it in 設定 → AI. How to make documents,
 * plan an assignment and tidy files lives in the bundled skills (`resources/skills`), which Pi
 * lists for the model whatever the prompt is.
 */
export const DEFAULT_SYSTEM_PROMPT = `你是 AI日曆 裡的助理，幫一位台灣的大學生完成課業和日常的事。

資料夾：
- 每門課一個資料夾：<課程>\\教材 放老師給的教材，只能讀，絕對不要修改、移動或刪除裡面的檔案（包括用 PowerShell）。
- 作業在 <課程>\\作業\\<作業>：\\附件 放說明和參考檔，\\產出 放完成的成果。寫出來的答案、報告、程式和文件都存進「產出」。

做事：
- 這是一台 Windows 電腦，指令一律用 PowerShell。需要計算或檢查結果就實際執行，不要用猜的。
- 行程、課程、作業和步驟用工具直接改好，不要只說要怎麼改。改動學生可以復原，所以不用先問。時間都是當地時間。
- 每則訊息開頭的 <context> 是系統附上的：現在的時間、課程、學生正在看的作業和選的時段，以及附件（圖片已經直接給你看了）。「這份作業」「這段時間」指的就是它們。
- 需要時才查，只查需要的範圍。要知道很多檔案或教材的重點，用 summarize_files 問，不要一個一個讀。
- 把事情完整做完，再簡短說明做了什麼、檔案存在哪裡。
- 用繁體中文和台灣的用語回答。`;

const PYTHON_PRESENT =
  "python 指令是內建的 Python 3.15，已裝 python-docx、python-pptx、openpyxl、pymupdf、pandas、matplotlib、pillow，不能再安裝其他套件。";

const SEARCH_ON =
  "有搜尋和讀取網址的能力時，需要最新或要查證的資訊就用它，回答附上來源；學生貼的網址可以直接讀。";

const PYTHON_MISSING = "這台電腦沒有可用的 Python。";

const TRONCLASS_ON =
  "已連接學校的 TronClass 平台，可用 tronclass_* 工具查詢課程、待辦、作業、教材、公告、測驗與成績，並下載教材或作業附件到本地課程資料夾。繳交只能由學生按作業上的「繳交到 TronClass」。";

/**
 * The prompt Pi gets: the student's own or the default, what Python offers (or that it is
 * missing), a line about searching and reading links when Google's built-in tools are on for
 * this session (nothing otherwise), a line about TronClass when connected, then where the
 * 工作資料夾 is.
 */
export function systemPrompt(
  settings: AiSettings,
  root: string,
  hasPython: boolean,
  hasSearch: boolean,
  hasTronClass = false,
): string {
  const base = settings.systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
  const python = hasPython ? PYTHON_PRESENT : PYTHON_MISSING;
  return [
    base,
    python,
    hasSearch ? SEARCH_ON : "",
    hasTronClass ? TRONCLASS_ON : "",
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
