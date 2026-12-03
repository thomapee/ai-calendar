import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { Grounding } from "../../shared/agent";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * A Google request with `googleSearch` and `urlContext` added to its tools and the flag that lets
 * them sit next to our function tools; undefined for a payload that is not a Google request (the
 * caller then leaves it as it is). The input is not changed.
 */
export function withGoogleTools(payload: unknown): Obj | undefined {
  if (!isObj(payload) || !isObj(payload.config)) return undefined;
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

/**
 * The inline Pi extension: adds Google Search and URL context to every Gemini request and keeps
 * each reply's sources on the finished message, so they are saved in the conversation file.
 */
export function googleToolsExtension(): ExtensionFactory {
  return (pi) => {
    const capture = groundingCapture();

    pi.on("before_provider_request", (event) => {
      capture.reset();
      return withGoogleTools(event.payload);
    });

    pi.on("provider_stream_event", (event) => {
      capture.add(event.data);
    });

    pi.on("message_end", (event) => {
      const message = event.message;
      if (message.role !== "assistant") return undefined;
      const grounding = capture.take();
      if (message.stopReason === "error" || !grounding) return undefined;
      return { message: { ...message, grounding } };
    });
  };
}
