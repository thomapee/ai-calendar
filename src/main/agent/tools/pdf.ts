import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { access, mkdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import { ActionError } from "../../actions";
import { STOPPED } from "../../browser";
import {
  insideAny,
  MATERIALS_REFUSAL,
  readRefusal,
  writeRefusal,
  type Reach,
} from "../guard";
import { appTool } from "./define";

export type PdfDeps = {
  /** The 工作資料夾. */
  root: () => string;
  /** Where the AI's file tools read and write; the PDF and what the page shows stay within it. */
  reach: Reach;
  /** Every course's 教材 folder, absolute. */
  materialDirs: () => readonly string[];
  /** Prints a local HTML file to a PDF (see `main/browser`). */
  printToPdf: (
    htmlPath: string,
    pdfPath: string,
    opts: { landscape?: boolean; allowFile?: (file: string) => boolean },
    signal?: AbortSignal,
  ) => Promise<void>;
};

/** `export_pdf`: the AI's way to a PDF, through an HTML file it wrote. */
export function pdfTools(deps: PdfDeps): ToolDefinition[] {
  return [
    appTool({
      name: "export_pdf",
      label: APP_TOOL_LABELS.export_pdf!,
      description:
        "Print an HTML file to an A4 PDF (Chromium, backgrounds kept, JavaScript off). Both paths in the 工作資料夾 (relative starts there), the PDF not in 教材.",
      params: z.object({
        htmlPath: z.string().min(1),
        pdfPath: z.string().min(1),
        landscape: z.boolean().optional(),
      }),
      run: async ({ htmlPath, pdfPath, landscape }, ctx) => {
        const root = deps.root();
        const html = path.resolve(root, htmlPath);
        const pdf = path.resolve(root, pdfPath);
        const why =
          readRefusal(html, deps.reach) ?? writeRefusal(pdf, deps.reach);
        if (why) throw new ActionError(why);
        if (!/\.html?$/i.test(html))
          throw new ActionError("要輸出的檔案必須是 .html 或 .htm");
        if (!/\.pdf$/i.test(pdf))
          throw new ActionError("輸出的檔名必須以 .pdf 結尾");
        if (insideAny(pdf, deps.materialDirs()))
          throw new ActionError(MATERIALS_REFUSAL);
        try {
          await access(html);
        } catch {
          throw new ActionError("找不到 HTML 檔");
        }
        try {
          await mkdir(path.dirname(pdf), { recursive: true });
          // The page may show pictures from the 工作資料夾, nothing from elsewhere or the web.
          const allowFile = (file: string) =>
            readRefusal(file, deps.reach) === null;
          await deps.printToPdf(
            html,
            pdf,
            { landscape, allowFile },
            ctx?.signal,
          );
        } catch (err) {
          if (ctx?.signal?.aborted) throw new ActionError(STOPPED);
          const code = (err as { code?: unknown } | null)?.code;
          if (code === "EBUSY" || code === "EPERM")
            throw new ActionError("PDF 正在被其他程式開著，請先關掉再匯出");
          const why = err instanceof Error ? err.message : String(err);
          throw new ActionError(`匯出 PDF 失敗：${why}`);
        }
        return `已匯出 PDF：${pdf}`;
      },
    }),
  ];
}
