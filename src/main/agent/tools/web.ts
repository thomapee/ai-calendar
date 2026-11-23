import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import { ActionError } from "../../actions";
import { checkWebUrl, STOPPED, type Page } from "../../browser";
import { appTool } from "./define";

/** The model that answers searches; it works on a free Google key. */
export const SEARCH_MODEL = "gemini-2.5-flash";
const SEARCH_TIMEOUT_MS = 30_000;

export type WebDeps = {
  readPage: (url: string, signal?: AbortSignal) => Promise<Page>;
  /** The saved Google key, read at each call: the student may add it later. */
  googleKey: () => Promise<string | null>;
  fetch: typeof fetch;
};

type Grounded = {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    groundingMetadata?: {
      groundingChunks?: { web?: { title?: string; uri?: string } }[];
    };
  }[];
};

/** The answer and its numbered sources from a grounded `generateContent` response. */
function formatAnswer(body: Grounded): string {
  const candidate = body.candidates?.[0];
  const answer = (candidate?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  const seen = new Set<string>();
  const sources: string[] = [];
  for (const chunk of candidate?.groundingMetadata?.groundingChunks ?? []) {
    const uri = chunk.web?.uri;
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    sources.push(`${sources.length + 1}. ${chunk.web?.title || uri} — ${uri}`);
  }
  if (sources.length === 0) return answer || "沒有找到結果";
  return `${answer}\n\n來源：\n${sources.join("\n")}`;
}

async function search(
  deps: WebDeps,
  query: string,
  outer?: AbortSignal,
): Promise<string> {
  const key = await deps.googleKey();
  if (!key)
    throw new ActionError(
      "搜尋失敗：還沒有 Google 的 API 金鑰，請到設定 → AI 貼上",
    );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  const stop = () => controller.abort();
  if (outer?.aborted) stop();
  outer?.addEventListener("abort", stop, { once: true });
  // 已停止 when the student stopped it, 逾時 when our own timer did.
  const aborted = () =>
    new ActionError(outer?.aborted ? STOPPED : "搜尋失敗：逾時");
  try {
    let res: Response;
    try {
      res = await deps.fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${SEARCH_MODEL}:generateContent`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": key,
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: query }] }],
            tools: [{ google_search: {} }],
          }),
          signal: controller.signal,
        },
      );
    } catch (err) {
      if (controller.signal.aborted) throw aborted();
      void err;
      throw new ActionError("搜尋失敗：連不上 Google");
    }
    if (!res.ok) {
      const detail = await res
        .json()
        .then(
          (b) => (b as { error?: { message?: string } }).error?.message ?? "",
        )
        .catch(() => "");
      const limit = res.status === 429 ? "（用量已達上限）" : "";
      throw new ActionError(
        `搜尋失敗：${[`${res.status}`, detail].filter(Boolean).join(" ")}${limit}`,
      );
    }
    let body: Grounded;
    try {
      body = (await res.json()) as Grounded;
    } catch (err) {
      // The timer (or 停止) can fire while the body is still arriving.
      if (controller.signal.aborted || (err as Error)?.name === "AbortError")
        throw aborted();
      throw err;
    }
    return formatAnswer(body);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", stop);
  }
}

/** `read_webpage`, and `web_search` when `withSearch` (a Google key exists). */
export function webTools(deps: WebDeps, withSearch: boolean): ToolDefinition[] {
  const tools = [
    appTool({
      name: "read_webpage",
      label: APP_TOOL_LABELS.read_webpage!,
      description:
        "Open an http(s) web page in a hidden browser (JavaScript runs) and return its title, final URL and visible text, at most 40,000 characters. Use it for links the student pastes.",
      params: z.object({ url: z.string().min(1) }),
      run: async ({ url }, ctx) => {
        let checked: string;
        try {
          checked = checkWebUrl(url);
        } catch (err) {
          throw new ActionError(
            err instanceof Error ? err.message : String(err),
          );
        }
        try {
          const page = await deps.readPage(checked, ctx?.signal);
          return `標題：${page.title}\n網址：${page.url}\n\n${page.text}`;
        } catch (err) {
          if (ctx?.signal?.aborted) throw new ActionError(STOPPED);
          const why = err instanceof Error ? err.message : String(err);
          throw new ActionError(`讀取網頁失敗：${why}`);
        }
      },
    }),
  ];
  if (withSearch)
    tools.push(
      appTool({
        name: "web_search",
        label: APP_TOOL_LABELS.web_search!,
        description:
          "Search the web with Google and return an answer with numbered source URLs. Use it for recent or fact-checked information; cite the sources in your reply.",
        params: z.object({ query: z.string().min(1) }),
        run: ({ query }, ctx) => search(deps, query, ctx?.signal),
      }),
    );
  return tools;
}
