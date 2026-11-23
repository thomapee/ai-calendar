import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { Grounding } from "../../shared/agent";

/** Shown in the conversation when Google would not let this key search. */
export const NO_SEARCH_NOTICE =
  "這個金鑰沒有開通 Google 搜尋，這次先不搜尋回答";

/** Gemini 3 and later take Google Search and URL context next to our own tools. */
const SEARCH_MODEL_ID = /^gemini-([3-9]|\d{2,})/;

/** Whether the provider and model take Google's built-in search and URL reading. */
export function supportsGoogleTools(provider: string, modelId: string) {
  return provider === "google" && SEARCH_MODEL_ID.test(modelId);
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * The Google request with `googleSearch` and `urlContext` added to its tools and the flag that
 * lets them sit next to our function tools; undefined when the request is not for a Gemini 3+
 * model (the caller then leaves it as it is). The input is not changed.
 */
export function withGoogleTools(
  payload: unknown,
  provider: string,
  supports: typeof supportsGoogleTools = supportsGoogleTools,
): Obj | undefined {
  if (!isObj(payload) || !isObj(payload.config)) return undefined;
  if (!supports(provider, text(payload.model))) return undefined;
  const config = payload.config;
  const have = list(config.tools);
  const missing = [{ googleSearch: {} }, { urlContext: {} }].filter(
    (t) => !have.some((h) => isObj(h) && Object.keys(t)[0]! in h),
  );
  return {
    ...payload,
    config: {
      ...config,
      tools: [...have, ...missing],
      toolConfig: {
        ...(isObj(config.toolConfig) ? config.toolConfig : {}),
        includeServerSideToolInvocations: true,
      },
    },
  };
}

const REFUSAL_STATUS =
  /(?<![\d])(?:400|403)(?![\d])|INVALID_ARGUMENT|PERMISSION_DENIED|FAILED_PRECONDITION/;
const BUILT_IN_TOOL =
  /google[_ ]?search|grounding|url[_ ]?context|built-?in tools?|search tool/i;
const NOT_ALLOWED =
  /billing|billed|not (?:be )?(?:supported|enabled|available|allowed)|unsupported|free tier|paid|upgrade|requires?|permission|disabled/i;

/**
 * Whether a provider error says Google refuses the built-in tools for this key: a 400 or 403
 * (or INVALID_ARGUMENT, PERMISSION_DENIED, FAILED_PRECONDITION) that names search, grounding,
 * URL context or built-in tools and says billing, "not supported / enabled / available",
 * a free tier, a missing permission and the like. A rate limit (429) is not one, and neither
 * is a bad key, so those keep their own messages.
 */
export function isToolsRefusal(message: string): boolean {
  return (
    !/\b429\b|RESOURCE_EXHAUSTED/.test(message) &&
    REFUSAL_STATUS.test(message) &&
    BUILT_IN_TOOL.test(message) &&
    NOT_ALLOWED.test(message)
  );
}

/** Pi retries an error that looks like a busy server, so the refusal is rewritten to look like one. */
const RETRYABLE_TEXT =
  "service unavailable: Google 搜尋沒有開通，改用不搜尋重試";

/**
 * Gathers a reply's sources from the raw stream chunks: grounding chunks (one per link),
 * search queries, Google's search suggestions and the statuses of the links it read.
 */
export function groundingCapture() {
  let sources = new Map<string, string>();
  let queries = new Set<string>();
  let suggestionsHtml = "";
  let urls = new Map<string, string>();

  const reset = () => {
    sources = new Map();
    queries = new Set();
    suggestionsHtml = "";
    urls = new Map();
  };

  return {
    reset,
    add(chunk: unknown): void {
      if (!isObj(chunk)) return;
      for (const candidate of list(chunk.candidates)) {
        if (!isObj(candidate)) continue;
        const g = candidate.groundingMetadata;
        if (isObj(g)) {
          for (const q of list(g.webSearchQueries))
            if (text(q)) queries.add(text(q));
          for (const c of list(g.groundingChunks)) {
            const web = isObj(c) && isObj(c.web) ? c.web : null;
            const uri = text(web?.uri);
            if (!/^https?:\/\//i.test(uri) || sources.has(uri)) continue;
            sources.set(uri, text(web?.title) || uri);
          }
          const html = isObj(g.searchEntryPoint)
            ? text(g.searchEntryPoint.renderedContent)
            : "";
          if (html) suggestionsHtml = html;
        }
        const u = candidate.urlContextMetadata;
        if (isObj(u))
          for (const m of list(u.urlMetadata)) {
            if (!isObj(m) || !text(m.retrievedUrl)) continue;
            urls.set(text(m.retrievedUrl), text(m.urlRetrievalStatus));
          }
      }
    },
    /** What was gathered since the last `take` or `reset`, or null when there is nothing. */
    take(): Grounding | null {
      const grounding: Grounding = {
        sources: [...sources].map(([uri, title]) => ({ title, uri })),
        queries: [...queries],
        urls: [...urls].map(([url, status]) => ({ url, status })),
      };
      const html = suggestionsHtml;
      reset();
      const empty =
        !grounding.sources.length &&
        !grounding.queries.length &&
        !grounding.urls.length &&
        !html;
      if (empty) return null;
      return html ? { ...grounding, suggestionsHtml: html } : grounding;
    },
  };
}

export type GoogleToolsOptions = {
  /** The session's provider. */
  provider: string;
  /** Whether the built-in tools are on now (the model supports them and the key was not refused). */
  enabled: () => boolean;
  /** Called when Google refused the built-in tools for this key. */
  onRefused: () => void;
  /** Which provider and model take the tools; Gemini 3+ on Google unless a test says otherwise. */
  supports?: typeof supportsGoogleTools;
};

/**
 * The inline Pi extension: adds Google Search and URL context to each Gemini 3+ request, keeps
 * each reply's sources on the finished message (so they are saved in the conversation file),
 * and turns a "this key may not use them" error into a notice plus a retry without them.
 */
export function googleToolsExtension(
  options: GoogleToolsOptions,
): ExtensionFactory {
  return (pi) => {
    const capture = groundingCapture();

    pi.on("before_provider_request", (event) => {
      capture.reset();
      if (!options.enabled()) return undefined;
      return withGoogleTools(event.payload, options.provider, options.supports);
    });

    pi.on("provider_stream_event", (event) => {
      if (options.enabled()) capture.add(event.data);
    });

    pi.on("message_end", (event) => {
      const message = event.message;
      if (message.role !== "assistant") return undefined;
      if (message.stopReason === "error") {
        capture.reset();
        if (!options.enabled() || !isToolsRefusal(message.errorMessage ?? ""))
          return undefined;
        options.onRefused();
        return {
          message: {
            ...message,
            errorMessage: RETRYABLE_TEXT,
            notice: NO_SEARCH_NOTICE,
          },
        };
      }
      const grounding = capture.take();
      return grounding ? { message: { ...message, grounding } } : undefined;
    });
  };
}
