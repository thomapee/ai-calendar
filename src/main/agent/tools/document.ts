import type { ImageContent } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { imageMime } from "../../../shared/attachments";
import { ActionError, STOPPED } from "../../actions";
import { resizedImage } from "../attachments";
import { readRefusal, type Reach } from "../guard";
import { appTool, MAX_OUTPUT_BYTES } from "./define";

export type DocumentDeps = {
  /** The 工作資料夾; a relative path starts here. */
  root: () => string;
  /** Where it may read: the 工作資料夾, pasted attachments. */
  reach: Reach;
  /** The bundled Python and the script that reads documents; null when there is no Python. */
  python: { exe: string; script: string } | null;
};

/** The last page when `pages` gives none: a call reads on to the end, or until the cap. */
const TO_END = 1_000_000;
const TIMEOUT_MS = 120_000;
export const NO_PYTHON = "這台電腦沒有可用的 Python，讀不了文件";
// Neither asks for the same call again: it would fail the same way.
const FAILED = "讀取文件失敗；用 pages 只讀需要的幾頁";
const TIMED_OUT = "這個檔案 2 分鐘內沒讀完；用 pages 只讀需要的幾頁";

/** Why a page comes with a picture: little text, a figure on it, or the model asked. */
type Why = "sparse" | "figure" | "asked";
type Page = { n: number; text: string; images: { path: string; why: Why }[] };
type Result = {
  error?: string;
  total: number;
  unit: string;
  /** Some page had a picture left out: a call sends at most 8. */
  capped?: boolean;
  pages: Page[];
  /** Long running text: its headings (lines starting with #), each with the 段 it is in. */
  outline?: [number, string][];
  /** What `find` or `section` found, or a long document's outline: given as it is. */
  text?: string;
  /** The pages a `section` of a paged file stands for (those whose title names it). */
  picked?: { section: string; pages: number[] };
};

const NOTES: Record<Why, string> = {
  sparse: "（文字很少，見附圖）",
  figure: "（這頁有圖，見附圖）",
  asked: "（見附圖）",
};

/**
 * "3" or "5-12" as [first, last]; none is the whole file. A call reads as many of them as fit
 * under the output cap: a page cap would leave room unused, and the model would read the rest
 * with code of its own, without the pictures.
 */
function parsePages(pages: string | undefined): [number, number] {
  if (pages === undefined || pages.trim() === "") return [1, TO_END];
  const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(pages);
  const first = Number(m?.[1]);
  const last = m?.[2] === undefined ? first : Number(m[2]);
  if (!m || first < 1 || last < first)
    throw new ActionError('頁碼的寫法要像 "3" 或 "5-12"');
  return [first, last];
}

/** One run of the script, which prints the pages as JSON. */
async function runPython(
  python: NonNullable<DocumentDeps["python"]>,
  args: string[],
  signal: AbortSignal | undefined,
): Promise<Result> {
  let stdout: Buffer;
  try {
    stdout = await new Promise<Buffer>((resolve, reject) => {
      execFile(
        python.exe,
        [python.script, ...args],
        {
          maxBuffer: 64 * 1024 * 1024,
          timeout: TIMEOUT_MS,
          windowsHide: true,
          encoding: "buffer",
          signal,
        },
        (err, out, stderr) =>
          err
            ? reject(
                new Error(stderr.toString("utf-8") || err.message, {
                  cause: err,
                }),
              )
            : resolve(out),
      );
    });
  } catch (err) {
    if (signal?.aborted) throw new ActionError(STOPPED);
    console.error("read_document failed:", err);
    const killed = (err as { cause?: { killed?: boolean } }).cause?.killed;
    throw new ActionError(killed ? TIMED_OUT : FAILED);
  }
  try {
    return JSON.parse(stdout.toString("utf-8")) as Result;
  } catch {
    throw new ActionError(FAILED);
  }
}

/**
 * The text of a PDF, Word, PowerPoint, Excel or HTML file, extracted by code (the bundled
 * Python), with page images for pages that hold little text. Read-only, so it works on 教材 too.
 * The model reaches it through `read` (`withDocuments`).
 */
export function documentTools(deps: DocumentDeps): ToolDefinition[] {
  return [
    appTool({
      name: "read_document",
      label: "讀取",
      description: "",
      params: z.object({
        path: z.string(),
        pages: z.string().optional().describe('"3" or "5-12"'),
        section: z.string().optional(),
        find: z.string().optional(),
        pageImages: z
          .boolean()
          .optional()
          .describe("Every PDF page as an image too (formulas, layout)"),
      }),
      run: async (args, ctx) => {
        if (!deps.python) throw new ActionError(NO_PYTHON);
        const file = path.resolve(deps.root(), args.path);
        const why = readRefusal(file, deps.reach);
        if (why) throw new ActionError(why);
        if (!(await stat(file).catch(() => null))?.isFile())
          throw new ActionError(`找不到檔案：${path.basename(file)}`);
        const [first, last] = parsePages(args.pages);
        const find = args.find?.trim() || undefined;
        const section = args.section?.trim() || undefined;
        const temp = await mkdtemp(path.join(os.tmpdir(), "doc-"));
        try {
          const r = await runPython(
            deps.python,
            [
              file,
              temp,
              JSON.stringify({
                first,
                last,
                images: args.pageImages ? "all" : "auto",
                budget: TEXT_BUDGET,
                find,
                section,
                // Asked for nothing in particular: a long one comes as its outline first.
                outline:
                  args.pages === undefined &&
                  !args.pageImages &&
                  !find &&
                  !section,
              }),
            ],
            ctx?.signal,
          );
          if (r.error) throw new ActionError(r.error);
          if (r.text !== undefined) return { text: r.text, images: [] };
          return await compose(r, first);
        } finally {
          await rm(temp, { recursive: true, force: true });
        }
      },
    }),
  ];
}

/** The headings of the 段 not read yet are kept under this many UTF-8 bytes. */
const OUTLINE_BUDGET = 6144;
/** The pages' text is kept under this many UTF-8 bytes, leaving room for the notes. */
const TEXT_BUDGET = MAX_OUTPUT_BYTES - 2048 - OUTLINE_BUDGET;

const bytes = (text: string) => Buffer.byteLength(text, "utf-8");

/** The start of `text` that fits in `max` UTF-8 bytes, with no character cut in half. */
function cutBytes(text: string, max: number): string {
  return Buffer.from(text, "utf-8")
    .subarray(0, max)
    .toString("utf-8")
    .replace(/�+$/, "");
}

/**
 * The pages as text, with their pictures, stopping when the next page would not fit under the
 * output cap; the closing note names the last page actually read and how to go on.
 */
async function compose(
  r: Result,
  asked: number,
): Promise<{ text: string; images: ImageContent[] }> {
  const parts: string[] = [];
  const images: ImageContent[] = [];
  let used = 0;
  let last = 0;
  const read: number[] = [];
  let cutShort = false;
  for (const page of r.pages) {
    let text = page.text;
    const shown: ImageContent[] = [];
    for (const { path: file } of page.images) {
      const mime = imageMime(file) ?? "image/png";
      const image = await resizedImage(await readFile(file), mime).catch(
        () => null,
      );
      if (image) shown.push(image);
    }
    if (page.images.length > 0)
      text +=
        "\n" +
        (shown.length > 0 ? NOTES[page.images[0]!.why] : "（附圖讀不了）");
    const block = r.unit
      ? `--- 第 ${page.n} ${r.unit} ---
${text}`
      : text;
    const size = bytes(block);
    if (parts.length > 0 && used + size > TEXT_BUDGET) break;
    const kept =
      size > TEXT_BUDGET
        ? cutBytes(block, TEXT_BUDGET) + "\n（這一頁太長，後面省略）"
        : block;
    cutShort ||= kept !== block;
    parts.push(kept);
    used += bytes(kept);
    last = page.n;
    read.push(page.n);
    images.push(...shown);
  }
  if (r.picked) {
    const left = r.picked.pages.filter((n) => !read.includes(n));
    parts.push(
      `（共 ${r.total} ${r.unit}，標題有「${r.picked.section}」的是第 ${r.picked.pages.join("、")} ${r.unit}${left.length > 0 ? `；第 ${left.join("、")} ${r.unit}放不下，用 pages 讀` : ""}）`,
    );
  } else if (r.unit && !(r.total === 1 && r.unit === "段")) {
    // One segment of a plain file needs no note.
    if (parts.length === 0) {
      parts.push(`共 ${r.total} ${r.unit}，沒有第 ${asked} 之後的內容`);
    } else {
      const first = r.pages[0]!.n;
      const more =
        last < r.total
          ? `。要看後面的，用 pages 指定，例如 "${last + 1}-${r.total}"`
          : "";
      parts.push(
        `（共 ${r.total} ${r.unit}，這次讀了第 ${first}–${last} ${r.unit}${cutShort ? "，最後一個太長只列出前面" : ""}${more}）`,
      );
      const rest = outlineAfter(r.outline ?? [], last, r.unit);
      if (rest) parts.push(rest);
    }
  }
  if (r.capped)
    parts.push(
      "（圖片一次最多 8 張，有些頁的圖沒附上；用 pages 指定較少頁再讀）",
    );
  return { text: parts.join("\n\n"), images };
}

/**
 * The headings in the 段 after `last`, so the model picks the ones it needs instead of reading
 * everything or mapping the file with code of its own; cut to `OUTLINE_BUDGET`.
 */
function outlineAfter(
  outline: [number, string][],
  last: number,
  unit: string,
): string {
  const by = new Map<number, string[]>();
  for (const [n, heading] of outline)
    if (n > last) by.set(n, [...(by.get(n) ?? []), heading]);
  if (by.size === 0) return "";
  let text = "後面各段的標題：";
  for (const [n, headings] of by) {
    const line = `\n第 ${n} ${unit}：${headings.join("／")}`;
    if (bytes(text) + bytes(line) > OUTLINE_BUDGET - 64) {
      text += "\n（標題太多，後面省略）";
      break;
    }
    text += line;
  }
  return text;
}

/** Files `read` hands to the document reader; everything else goes to Pi's own read. */
const DOCUMENT = /\.(?:pdf|docx|pptx|xlsx|html?)$/i;
const HTML = /\.html?$/i;

type Props = Record<string, unknown>;
const propsOf = (t: ToolDefinition): Props =>
  (t.parameters as unknown as { properties: Props }).properties;

/**
 * Pi's `read` that also reads documents: a PDF, docx, pptx, xlsx or html goes to `document` (the tool
 * `documentTools` makes) with `pages` and `pageImages`, anything else to `read` with `offset` and
 * `limit`. One tool for every file, as the model expects.
 */
export function withDocuments(
  read: ToolDefinition,
  document: ToolDefinition,
): ToolDefinition {
  const doc = propsOf(document);
  return {
    ...read,
    parameters: {
      ...read.parameters,
      properties: {
        ...propsOf(read),
        ...Object.fromEntries(
          ["pages", "section", "find", "pageImages"].flatMap((key) =>
            doc[key] === undefined ? [] : [[key, doc[key]]],
          ),
        ),
      },
    },
    execute: (id, params, ...rest) => {
      const {
        path: file,
        pages,
        section,
        find,
        pageImages,
        offset,
        limit,
      } = params as {
        path?: unknown;
        pages?: unknown;
        section?: unknown;
        find?: unknown;
        pageImages?: unknown;
        offset?: unknown;
        limit?: unknown;
      };
      const only = (o: Record<string, unknown>) =>
        Object.fromEntries(
          Object.entries(o).filter(([, v]) => v !== undefined),
        );
      // An HTML page with offset or limit is read as its source: the AI edits the pages it
      // writes (for export_pdf), and edit needs their exact text.
      const source =
        typeof file === "string" &&
        HTML.test(file) &&
        (offset !== undefined || limit !== undefined);
      return typeof file === "string" && DOCUMENT.test(file) && !source
        ? document.execute(
            id,
            only({ path: file, pages, section, find, pageImages }),
            ...rest,
          )
        : read.execute(id, only({ path: file, offset, limit }), ...rest);
    },
  };
}
