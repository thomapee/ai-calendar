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

/** A page or slide with less text than this is taken for a scan or a picture. */
const MIN_CHARS = 40;

/** The text of a file, pages joined, and how much real text it has; throws an `ActionError` saying why not. */
async function textOf(
  python: NonNullable<DocumentDeps["python"]>,
  file: string,
  signal: AbortSignal | undefined,
): Promise<{ text: string; scanned: boolean }> {
  if (!(await stat(file).catch(() => null))?.isFile())
    throw new ActionError("找不到檔案");
  const r = await runPython(python, [file, "1", String(PAGES), "-"], signal);
  if (r.error) throw new ActionError(r.error);
  const chars = r.pages.reduce(
    (n, p) => n + p.text.replace(/\s/g, "").length,
    0,
  );
  const text = r.pages
    .map((p) =>
      r.unit && r.unit !== "段"
        ? `--- 第 ${p.n} ${r.unit} ---\n${p.text}`
        : p.text,
    )
    .join(r.unit === "段" ? "\n" : "\n\n")
    .trim();
  // Pages and slides with next to no text each are a scan or pictures; a plain file is empty.
  const paged = r.unit === "頁" || r.unit === "張投影片";
  const scanned = paged
    ? chars < MIN_CHARS * Math.max(1, r.pages.length)
    : chars === 0;
  return { text, scanned };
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
        /** Files that cannot be summarized, said after the answer. */
        const notes: string[] = [];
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
            const got = await textOf(deps.python, file, ctx?.signal);
            if (got.scanned) {
              notes.push(
                `【${name}】幾乎沒有可擷取的文字（可能是掃描檔或圖片），沒有摘要；要看內容請用 read_document，它會給頁面圖片。`,
              );
              continue;
            }
            text = got.text;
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
        if (read === 0 && notes.length > 0 && parts.length === 0)
          return notes.join("\n");
        if (read === 0)
          throw new ActionError(`沒有讀到任何檔案：${parts.join("；")}`);
        const answer = await deps.complete(
          {
            system: SYSTEM,
            user: `問題：${question}\n\n${parts.join("\n\n")}`,
          },
          ctx?.signal,
        );
        return [answer.trim() || "（沒有得到回答）", ...notes].join("\n\n");
      },
    }),
  ];
}
