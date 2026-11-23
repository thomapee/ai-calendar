import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { access, mkdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import { ActionError } from "../../actions";
import { STOPPED } from "../../browser";
import { insideMaterials, MATERIALS_REFUSAL } from "../guard";
import { appTool } from "./define";

export type PdfDeps = {
  /** The 工作資料夾. */
  root: () => string;
  /** Every course's 教材 folder, absolute. */
  materialDirs: () => readonly string[];
  /** Prints a local HTML file to a PDF (see `main/browser`). */
  printToPdf: (
    htmlPath: string,
    pdfPath: string,
    opts: { landscape?: boolean },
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
        'Print an HTML file to an A4 PDF with Chromium (system Chinese fonts, backgrounds kept, JavaScript off). Write the content as a self-contained .html file first: reference charts as <img> pointing to PNG files, use font-family "Microsoft JhengHei". Both paths must be inside the 工作資料夾 (relative paths start there); the PDF may not go into a 教材 folder. Set landscape for wide pages.',
      params: z.object({
        htmlPath: z
          .string()
          .min(1)
          .describe("The .html or .htm file to print."),
        pdfPath: z.string().min(1).describe("Where to write the .pdf."),
        landscape: z.boolean().optional(),
      }),
      run: async ({ htmlPath, pdfPath, landscape }, ctx) => {
        const root = deps.root();
        const html = path.resolve(root, htmlPath);
        const pdf = path.resolve(root, pdfPath);
        if (!insideMaterials(html, [root]) || !insideMaterials(pdf, [root]))
          throw new ActionError("檔案要在工作資料夾裡");
        if (!/\.html?$/i.test(html))
          throw new ActionError("要輸出的檔案必須是 .html 或 .htm");
        if (!/\.pdf$/i.test(pdf))
          throw new ActionError("輸出的檔名必須以 .pdf 結尾");
        if (insideMaterials(pdf, deps.materialDirs()))
          throw new ActionError(MATERIALS_REFUSAL);
        try {
          await access(html);
        } catch {
          throw new ActionError("找不到 HTML 檔");
        }
        try {
          await mkdir(path.dirname(pdf), { recursive: true });
          await deps.printToPdf(html, pdf, { landscape }, ctx?.signal);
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
