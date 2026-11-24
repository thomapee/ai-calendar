import type { ImageContent } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import { imageMime } from "../../../shared/attachments";
import { ActionError } from "../../actions";
import { STOPPED } from "../../browser";
import { resizedImage } from "../attachments";
import { appTool } from "./define";

export type DocumentDeps = {
  /** The 工作資料夾; a relative path starts here. */
  root: () => string;
  /** The bundled Python and the script that reads documents; null when there is no Python. */
  python: { exe: string; script: string; env?: NodeJS.ProcessEnv } | null;
};

/** Pages (or slides, or sheets) a call reads when `pages` is not given. */
const DEFAULT_PAGES = 20;
const TIMEOUT_MS = 120_000;
export const NO_PYTHON = "這台電腦沒有可用的 Python，讀不了文件";

type Page = { n: number; text: string; image: string | null };
export type Result = {
  error?: string;
  total: number;
  unit: string;
  first: number;
  last: number;
  pages: Page[];
};

/** "3" or "5-12" as [first, last]; the range is cut to `DEFAULT_PAGES` pages. */
function parsePages(pages: string | undefined): [number, number] {
  if (pages === undefined || pages.trim() === "") return [1, DEFAULT_PAGES];
  const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(pages);
  const first = Number(m?.[1]);
  const last = m?.[2] === undefined ? first : Number(m[2]);
  if (!m || first < 1 || last < first)
    throw new ActionError('頁碼的寫法要像 "3" 或 "5-12"');
  return [first, Math.min(last, first + DEFAULT_PAGES - 1)];
}

export function runPython(
  python: NonNullable<DocumentDeps["python"]>,
  args: string[],
  signal: AbortSignal | undefined,
): Promise<Result> {
  return new Promise((resolve, reject) => {
    execFile(
      python.exe,
      [python.script, ...args],
      {
        env: python.env,
        maxBuffer: 64 * 1024 * 1024,
        timeout: TIMEOUT_MS,
        windowsHide: true,
        encoding: "buffer",
        signal,
      },
      (err, stdout, stderr) => {
        if (signal?.aborted) return reject(new ActionError(STOPPED));
        if (err) {
          console.error("read_document failed:", err, stderr.toString("utf-8"));
          return reject(new ActionError("讀取文件失敗，請再試一次"));
        }
        try {
          resolve(JSON.parse(stdout.toString("utf-8")) as Result);
        } catch {
          reject(new ActionError("讀取文件失敗，請再試一次"));
        }
      },
    );
  });
}

/**
 * `read_document`: the text of a PDF, Word, PowerPoint, Excel or text file, extracted by code
 * (the bundled Python), with page images for pages that hold little text. Read-only, so it works
 * on 教材 too.
 */
export function documentTools(deps: DocumentDeps): ToolDefinition[] {
  return [
    appTool({
      name: "read_document",
      label: APP_TOOL_LABELS.read_document!,
      description:
        "Read a PDF, docx, pptx, xlsx, txt or md file (教材 too); sparse pages come back as images. First 20 pages by default.",
      params: z.object({
        path: z.string(),
        pages: z.string().optional().describe('"3" or "5-12"'),
      }),
      run: async (args, ctx) => {
        if (!deps.python) throw new ActionError(NO_PYTHON);
        const file = path.resolve(deps.root(), args.path);
        if (!(await stat(file).catch(() => null))?.isFile())
          throw new ActionError(`找不到檔案：${path.basename(file)}`);
        const [first, last] = parsePages(args.pages);
        const temp = await mkdtemp(path.join(os.tmpdir(), "doc-"));
        try {
          const r = await runPython(
            deps.python,
            [file, String(first), String(last), temp],
            ctx?.signal,
          );
          if (r.error) throw new ActionError(r.error);
          return await compose(r, first);
        } finally {
          await rm(temp, { recursive: true, force: true });
        }
      },
    }),
  ];
}

async function compose(
  r: Result,
  asked: number,
): Promise<{ text: string; images: ImageContent[] }> {
  const parts: string[] = [];
  const images: ImageContent[] = [];
  for (const page of r.pages) {
    let text = page.text;
    if (page.image) {
      const mime = imageMime(page.image) ?? "image/png";
      const image = await resizedImage(await readFile(page.image), mime).catch(
        () => null,
      );
      if (image) images.push(image);
      text += image ? "\n（文字很少，見附圖）" : "\n（文字很少，圖片也讀不了）";
    }
    parts.push(r.unit ? `--- 第 ${page.n} ${r.unit} ---\n${text}` : text);
  }
  if (r.unit) {
    const read =
      r.pages.length > 0 ? `${r.pages[0]!.n}–${r.pages.at(-1)!.n}` : "沒有";
    const more =
      r.pages.length > 0 && r.pages.at(-1)!.n < r.total
        ? `。要看其他的，用 pages 指定，例如 "${r.pages.at(-1)!.n + 1}-${Math.min(r.total, r.pages.at(-1)!.n + DEFAULT_PAGES)}"`
        : "";
    parts.push(
      r.pages.length === 0
        ? `共 ${r.total} ${r.unit}，沒有第 ${asked} 之後的內容`
        : `（共 ${r.total} ${r.unit}，這次讀了第 ${read}${more}）`,
    );
  }
  return { text: parts.join("\n\n"), images };
}
