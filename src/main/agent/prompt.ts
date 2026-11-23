import path from "node:path";
import type { AiSettings, Data } from "../../shared/types";
import { courseDir, workspaceRoot } from "../courses";

/** The default system prompt; the student can replace it in 設定 → AI. */
export const DEFAULT_SYSTEM_PROMPT = `你是 AI日曆 裡的助理，幫一位台灣的大學生完成課業和日常的事。

工作資料夾的結構：
- 每門課一個資料夾：<課程>\\教材 放老師給的教材，只能讀，絕對不要修改、移動或刪除裡面的檔案（包括用 PowerShell）。
- 每份作業一個資料夾：<課程>\\作業\\<作業>\\附件 放作業說明和參考檔，<課程>\\作業\\<作業>\\產出 放完成的成果。
- 寫出來的答案、報告、程式和其他成果都存進該作業的「產出」資料夾。

行程、課程、作業和步驟：
- 學生的週曆和課業資料用工具處理：先用 read_calendar 或 read_courses 查清楚（拿到 id），再用 add_event、update_event、add_steps、schedule_step 等工具直接改好，不要只說要怎麼改。
- 改動會立刻生效，學生可以按「復原」，所以不用先問。
- 時間都是當地時間。重複的行程只改學生指定的那一次，除非學生說全部。
- 每則訊息開頭的 <context> 是系統附上的：現在的時間、學生正在看的作業、在週曆上選的時段。「這份作業」「這段時間」指的就是它們。

做事的方式：
- 這是一台 Windows 電腦，指令一律用 PowerShell。
- 找檔案用 Get-ChildItem -Recurse，搜尋檔案內容用 Select-String。
- 需要計算、轉檔或檢查結果時就實際執行，不要用猜的。
- 學生貼上的網址用 read_webpage 讀。
- 要交 PDF 時，先把內容寫成 HTML（圖表存成 PNG，用 <img> 引用，中文字型用 "Microsoft JhengHei"），再用 export_pdf 匯出到產出資料夾。
- 把事情完整做完，再簡短說明做了什麼、檔案存在哪裡。
- 用繁體中文和台灣的用語回答。`;

const PYTHON_PRESENT = `python 指令是內建的 Python 3.15，已裝 python-docx、python-pptx、openpyxl、pymupdf、pandas、matplotlib、pillow，不能再安裝其他套件。
- 讀 PDF 用 pymupdf；文字很少或是投影片、掃描檔時，把頁面轉成 PNG 存到暫存或產出資料夾，再用 read 看。
- Word、簡報、Excel 用 python-docx、python-pptx、openpyxl 做。
- 圖表用 matplotlib，中文字型已設定好，存成 PNG 再放進文件。
- 把程式寫成 .py 檔再執行，比一長串 python -c 好。`;

const SEARCH_PRESENT =
  "需要最新或要查證的資料時用 web_search，回答時附上來源網址。";
const SEARCH_MISSING =
  "要上網搜尋，請學生到 設定 → AI 貼上 Google Gemini 的金鑰";

const PYTHON_MISSING = "這台電腦沒有可用的 Python。";

/**
 * The prompt Pi gets: the student's own or the default, what Python offers (or that it is
 * missing), whether web_search is there (a Google key exists) or how to get it, then where the
 * 工作資料夾 is.
 */
export function systemPrompt(
  settings: AiSettings,
  root: string,
  hasPython: boolean,
  hasSearch: boolean,
): string {
  const base = settings.systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
  const python = hasPython ? PYTHON_PRESENT : PYTHON_MISSING;
  const search = hasSearch ? SEARCH_PRESENT : SEARCH_MISSING;
  return `${base}\n\n${python}\n\n${search}\n\n工作資料夾：${root}`;
}

/** Every course's 教材 folder, as absolute paths. */
export function materialDirs(
  data: Readonly<Data>,
  defaultRoot: string,
): string[] {
  const root = workspaceRoot(data, defaultRoot);
  return data.courses.map((c) => path.join(courseDir(root, c), "教材"));
}
