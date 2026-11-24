import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "./pi";

/*
 * 「自動（建議）」: on Google a conversation starts on the cheap model and moves to the strong
 * one the first time a message is 複雜, and then stays there (one change at most, so the prompt
 * cache is lost once). One short call to the cheap model sorts each message while the
 * conversation is still on it.
 */

/** The model id stored in the settings for 「自動（建議）」. */
export const AUTO_MODEL = "auto";

export type Routing = {
  /** The provider that has an automatic mode. */
  provider: string;
  strong: string;
  cheap: string;
  /** Thinking level on the cheap model. */
  cheapThinking: "low";
};

export const GOOGLE_ROUTING: Routing = {
  provider: "google",
  strong: "gemini-4-hydrogen",
  cheap: "gemini-3.5-flash-lite",
  cheapThinking: "low",
};

/** Whether the settings choose the automatic mode. */
export function isAuto(
  ai: { provider: string; model: string },
  routing: Routing,
): boolean {
  return ai.provider === routing.provider && ai.model === AUTO_MODEL;
}

export type ClassifyInput = {
  /** The last few user and assistant texts, oldest first; no tool parts. */
  history: string[];
  /** The new message with its `<context>`. */
  message: string;
};
export type Choice = "simple" | "complex";
/** What a classifier says, and what its call cost (to be counted in the conversation). */
export type Classified = { choice: Choice; usage?: Usage };
export type Classify = (
  input: ClassifyInput,
  signal: AbortSignal,
) => Promise<Classified>;

export const CLASSIFY_TIMEOUT_MS = 4000;

/**
 * Which model answers the next message. The strong model, once in use, stays without a call;
 * a message with attachments is 複雜 without one; otherwise `classify` decides, and a failure or
 * a slow answer means 複雜.
 */
export async function route(
  classify: Classify,
  input: ClassifyInput & {
    currentModel: string | undefined;
    strong: string;
    hasAttachments: boolean;
    timeoutMs?: number;
  },
): Promise<Classified> {
  if (input.currentModel === input.strong || input.hasAttachments)
    return { choice: "complex" };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("classifier timed out"));
    }, input.timeoutMs ?? CLASSIFY_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([
      classify(
        { history: input.history, message: input.message },
        controller.signal,
      ),
      timeout,
    ]);
    return result.choice === "simple"
      ? result
      : { ...result, choice: "complex" };
  } catch {
    return { choice: "complex" };
  } finally {
    clearTimeout(timer);
  }
}

/** Adapted from Gemini CLI's classifier, for a student's week and files. */
const RUBRIC = `你是一個分類器，判斷學生這則訊息該交給「簡單」還是「複雜」的模型處理。只輸出 JSON：{"model_choice":"simple"} 或 {"model_choice":"complex"}。

simple：明確、範圍小的任務，大約 1 到 3 個工具步驟就能完成，例如新增、移動或刪除一兩個行程、改一個作業的截止日、快速的問答、查一下行程或作業。
complex：需要 4 個以上步驟，或要讀教材或檔案、做 Word／簡報／Excel／PDF 文件、規劃或拆解作業、寫程式、整理資料夾、需要推理或判斷，或意思不明確、需要先釐清。

有附件一律是 complex。拿不準時選 complex。`;

/** The reply as `{"model_choice": "simple" | "complex"}`, parsed strictly. */
export function parseChoice(text: string): Choice {
  const value: unknown = JSON.parse(text.trim());
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value);
    const choice = (value as { model_choice?: unknown }).model_choice;
    if (keys.length === 1 && (choice === "simple" || choice === "complex"))
      return choice;
  }
  throw new Error("not a classifier answer");
}

/** The classifier that asks the cheap model through the runtime (the key is set on it). */
export function createClassifier(
  runtime: ModelRuntime,
  routing: Routing,
): Classify {
  return async ({ history, message }, signal) => {
    const model = runtime.getModel(routing.provider, routing.cheap);
    if (!model) throw new Error("the cheap model is not available");
    const earlier = history.length
      ? `前面的對話：\n${history.join("\n")}\n\n`
      : "";
    const reply: AssistantMessage = await runtime.completeSimple(
      model,
      {
        systemPrompt: RUBRIC,
        messages: [
          {
            role: "user",
            content: `${earlier}新的訊息：\n${message}`,
            timestamp: Date.now(),
          },
        ],
      },
      {
        signal,
        maxTokens: 512,
        // Minimal where the model takes it, otherwise no thinking.
        ...(model.thinkingLevelMap?.minimal === null
          ? {}
          : { reasoning: "minimal" as const }),
      },
    );
    if (reply.stopReason === "error" || reply.stopReason === "aborted")
      throw new Error(reply.errorMessage ?? "classifier failed");
    const text = reply.content
      .map((c) => (c.type === "text" ? c.text : ""))
      .join("");
    // An answer that is not the JSON still cost something, so it is counted.
    try {
      return { choice: parseChoice(text), usage: reply.usage };
    } catch {
      return { choice: "complex", usage: reply.usage };
    }
  };
}
