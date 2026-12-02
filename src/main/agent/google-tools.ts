import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { Grounding } from "../../shared/agent";
import { isBadKey, readProviderError } from "./provider-error";

/** Shown in the conversation when Google would not let this key search. */
export const NO_SEARCH_NOTICE =
  "這個金鑰沒有開通 Google 搜尋，這次先不搜尋回答";

/** Shown when Google search was over its limit (429): the tools stay on for the next request. */
export const SEARCH_LIMITED_NOTICE =
  "Google 搜尋暫時超過用量，這次先不搜尋回答";

/**
 * Gemini 3 and later take Google Search and URL context next to our own tools; so do Pi's
 * Google aliases (`gemini-flash-latest`, `gemini-flash-lite-latest`, `gemini-pro-latest`).
 */
const SEARCH_MODEL_ID =
  /^gemini-(?:[3-9]|\d{2,}|(?:flash|flash-lite|pro)-latest$)/;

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

/**
 * Whether a failed request with the tools may have failed because of them: Google refuses a
 * request it will not run as a client error (400, 403, or 429 with no quota for search), not as
 * a refused key, an unknown model, a server error or a network failure. Only those are retried
 * without the tools, so other failures cost no second request.
 */
function mayBeTheTools(errorMessage: string): boolean {
  const e = readProviderError(errorMessage);
  return (
    (e.status === 400 || e.status === 403 || e.status === 429) && !isBadKey(e)
  );
}

/** Pi retries an error that looks like a busy server, so the first failure is rewritten to look like one. */
const RETRYABLE_TEXT = "service unavailable: retrying without Google search";

/** Gathers a reply's sources from the raw stream chunks: grounding chunks and Google's search suggestions. */
export function groundingCapture() {
  let sources = new Map<string, string>();
  let suggestionsHtml = "";

  const reset = () => {
    sources = new Map();
    suggestionsHtml = "";
  };

  return {
    reset,
    add(chunk: unknown): void {
      if (!isObj(chunk)) return;
      for (const candidate of list(chunk.candidates)) {
        const g = isObj(candidate) ? candidate.groundingMetadata : undefined;
        if (!isObj(g)) continue;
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
    },
    /** What was gathered since the last `take` or `reset`, or null when there is nothing. */
    take(): Grounding | null {
      const grounding: Grounding = {
        sources: [...sources].map(([uri, title]) => ({ title, uri })),
      };
      const html = suggestionsHtml;
      reset();
      if (!grounding.sources.length && !html) return null;
      return html ? { ...grounding, suggestionsHtml: html } : grounding;
    },
  };
}

export type GoogleToolsOptions = {
  /** The session's provider. */
  provider: string;
  /** Whether the built-in tools are on now (the model supports them and the key was not refused). */
  enabled: () => boolean;
  /** Called when a request without the tools worked after one with them failed: this key may not use them. */
  onRefused: () => void;
  /** Whether Pi handles this failed message itself (retries it, or compacts); then it is none of ours. */
  isTransient: (message: unknown) => boolean;
  /** Which provider and model take the tools; Gemini 3+ on Google unless a test says otherwise. */
  supports?: typeof supportsGoogleTools;
};

/**
 * The inline Pi extension: adds Google Search and URL context to each Gemini 3+ request and
 * keeps each reply's sources on the finished message (so they are saved in the conversation file).
 *
 * It never guesses Google's wording for "this key may not search". When a request that carried
 * the tools ends in a client error Pi would not retry (`mayBeTheTools`, read from the status), the
 * turn is retried once without them, using
 * Pi's own auto-retry (the failed message is made to look retryable; the original error stays on
 * it as `originalError`). If that retry works, the key is marked refused and the reply gets a
 * notice; after a 429 it gets a notice but the key keeps the tools, since a rate limit passes.
 * If it fails too, the original error is shown and the tools stay on for the key.
 */
export function googleToolsExtension(
  options: GoogleToolsOptions,
): ExtensionFactory {
  return (pi) => {
    const capture = groundingCapture();
    /** Whether the latest request carried the tools. */
    let carried = false;
    /** Set between the failure and the retry that follows it: the error that started it. */
    let probe: { original: string; limited: boolean } | null = null;

    pi.on("before_agent_start", () => {
      // A retry Pi declined leaves a stale probe; a new run starts clean.
      probe = null;
      return undefined;
    });

    pi.on("before_provider_request", (event) => {
      capture.reset();
      carried = false;
      if (probe || !options.enabled()) return undefined;
      const changed = withGoogleTools(
        event.payload,
        options.provider,
        options.supports,
      );
      carried = changed !== undefined;
      return changed;
    });

    pi.on("provider_stream_event", (event) => {
      if (carried) capture.add(event.data);
    });

    pi.on("message_end", (event) => {
      const message = event.message;
      if (message.role !== "assistant") return undefined;
      if (message.stopReason === "error") {
        capture.reset();
        const error = message.errorMessage ?? "";
        if (probe) {
          // The retry without the tools failed too: the tools were not the cause.
          const { original } = probe;
          probe = null;
          return { message: { ...message, errorMessage: original } };
        }
        if (!carried || options.isTransient(message) || !mayBeTheTools(error))
          return undefined;
        probe = {
          original: error,
          // A 429 is a rate limit that passes, unless the key's quota for search is 0.
          limited:
            readProviderError(error).status === 429 &&
            !/\blimit:\s*0\b/.test(error),
        };
        return {
          message: {
            ...message,
            errorMessage: RETRYABLE_TEXT,
            originalError: error,
          },
        };
      }
      if (probe) {
        const { limited } = probe;
        probe = null;
        if (message.stopReason === "aborted") return undefined;
        // A rate limit passes; only a refusal turns the tools off for the key.
        if (limited)
          return { message: { ...message, notice: SEARCH_LIMITED_NOTICE } };
        options.onRefused();
        return { message: { ...message, notice: NO_SEARCH_NOTICE } };
      }
      const grounding = capture.take();
      return grounding ? { message: { ...message, grounding } } : undefined;
    });
  };
}
