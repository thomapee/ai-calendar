import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import { ActionError } from "../../actions";
import { appTool } from "./define";
import { NO_PYTHON, runPython, type DocumentDeps } from "./document";

/** One request to the model that answers: no tools and no loop. */
export type SummarizeRequest = { system: string; user: string };

export type SummarizeDeps = DocumentDeps & {
  /**
   * Asks the cheap model (the session's own when the provider is not Google) and returns its
   * text. The call's cost is counted in the conversation by whoever supplies this.
   */
  complete: (
    request: SummarizeRequest,
    signal?: AbortSignal,
  ) => Promise<string>;
};

/** The most text of one file, and of all files together, that goes to the model. */
const PER_FILE = 20_000;
const TOTAL = 150_000;
/** Pages or slides read from one file. */
const PAGES = 200;

const SYSTEM = `你是學生的助理。根據使用者給的檔案內容回答問題，用繁體中文和台灣的用語。
- 每個檔案各回答一段，開頭標明檔名。
- 內容裡沒有的就說沒有，不要猜。
- 全部合起來控制在約 1,500 個 token（約 1,000 個中文字）以內，只寫重點。`;

/** The text of a file, pages joined; throws an `ActionError` saying why not. */
async function textOf(
  python: NonNullable<DocumentDeps["python"]>,
  file: string,
  signal: AbortSignal | undefined,
): Promise<string> {
  if (!(await stat(file).catch(() => null))?.isFile())
    throw new ActionError("找不到檔案");
  const r = await runPython(python, [file, "1", String(PAGES), "-"], signal);
  if (r.error) throw new ActionError(r.error);
  return r.pages
    .map((p) => (r.unit ? `--- 第 ${p.n} ${r.unit} ---\n${p.text}` : p.text))
    .join("\n\n")
    .trim();
}

/**
 * `summarize_files`: code extracts each file's text (as `read_document` does, text only), then
 * one call to a cheap model answers the question per file. The main model never reads the
 * files, and a call has a fixed upper cost.
 */
export function summarizeTools(deps: SummarizeDeps): ToolDefinition[] {
  return [
    appTool({
      name: "summarize_files",
      label: APP_TOOL_LABELS.summarize_files!,
      description:
        "Answer a question about 1-20 files (PDF, docx, pptx, xlsx, txt, md; 教材 too) with one cheap model call, without reading them yourself. Gives a short answer per file.",
      params: z.object({
        paths: z.array(z.string()).min(1).max(20),
        question: z.string().min(1),
      }),
      run: async ({ paths, question }, ctx) => {
        if (!deps.python) throw new ActionError(NO_PYTHON);
        const parts: string[] = [];
        let used = 0;
        let read = 0;
        for (const given of paths) {
          const file = path.resolve(deps.root(), given);
          const name = path.basename(file);
          const room = Math.min(PER_FILE, TOTAL - used);
          if (room <= 0) {
            parts.push(`【${name}】超過總量上限，沒有讀`);
            continue;
          }
          let text: string;
          try {
            text = await textOf(deps.python, file, ctx?.signal);
          } catch (err) {
            if (ctx?.signal?.aborted) throw err;
            const why = err instanceof ActionError ? err.message : "讀不了";
            parts.push(`【${name}】${why}`);
            continue;
          }
          const cut = text.length > room;
          const kept = cut ? text.slice(0, room) : text;
          used += kept.length;
          read += 1;
          parts.push(
            `【${name}】\n${kept}${cut ? `\n（以下省略，全文共 ${text.length} 字${room < PER_FILE ? "，超過總量上限" : ""}）` : ""}`,
          );
        }
        if (read === 0)
          throw new ActionError(`沒有讀到任何檔案：${parts.join("；")}`);
        const answer = await deps.complete(
          {
            system: SYSTEM,
            user: `問題：${question}\n\n${parts.join("\n\n")}`,
          },
          ctx?.signal,
        );
        return answer.trim() || "（沒有得到回答）";
      },
    }),
  ];
}
