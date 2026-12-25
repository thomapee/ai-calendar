import type { ModelId, ThinkingLevel } from "./types";

/** What the AI panel shows; built in the main process from Pi's session tree. */

export type ToolStepView = {
  id: string;
  tool: string;
  /** The path for file tools, the command for PowerShell, the pattern for grep and find. */
  summary: string;
  status: "running" | "done" | "error";
  output: string;
  /** For `edit` and `write`: the text before and after. */
  change: { path: string; before: string; after: string } | null;
};

/** What the AI panel carries along with each message: what the student is looking at. */
export type AiContext = {
  assignmentId?: string;
  /** A file or folder directly inside a course's 教材. */
  material?: { courseId: string; name: string };
};

/** What the picker beside the chat calls each model. */
export const MODEL_NAMES: Record<ModelId, string> = {
  "gemini-4-hydrogen": "Hydrogen（便宜）",
  "gemini-4-neon": "Neon（聰明）",
  antigravity: "Antigravity",
};

/** The model new data starts on. */
export const DEFAULT_MODEL: ModelId = "gemini-4-hydrogen";

/** What the picker calls each 思考程度. */
export const THINKING_NAMES: Record<ThinkingLevel, string> = {
  low: "思考：低",
  medium: "思考：中",
  high: "思考：高",
  xhigh: "思考：極高",
};

/** What the chat calls each of the AI's app tools. */
export const APP_TOOL_LABELS: Record<string, string> = {
  read_calendar: "查看行程",
  read_courses: "查看課程",
  add_event: "新增行程",
  update_event: "修改行程",
  save_course: "儲存課程",
  save_assignment: "儲存作業",
  delete: "刪除",
  export_pdf: "匯出 PDF",
  tronclass_download: "下載 TronClass 教材",
  tronclass_check: "重新整理作業",
  tronclass_submit: "繳交到 TronClass",
};

/** What Google's search gave one message of a reply: kept on the saved message. */
export type Grounding = {
  sources: { title: string; uri: string }[];
  /** Google's search suggestions as HTML, to be shown with the sources. */
  suggestionsHtml?: string;
};

export type AssistantPart =
  | { type: "text" | "thinking"; text: string }
  | { type: "tool"; step: ToolStepView }
  | {
      type: "sources";
      sources: Grounding["sources"];
      suggestionsHtml?: string;
    };

export type AssistantView = {
  id: string;
  parts: AssistantPart[];
  /** Why the reply failed, in Traditional Chinese. */
  error: string | null;
  /** The student pressed 停止. */
  stopped: boolean;
};

/** A file the student attached to a message. */
export type AttachmentView = {
  /** Absolute path; also what the AI was given. */
  path: string;
  name: string;
  /** An image the model sees inline (png, jpeg, webp). */
  isImage: boolean;
  /** The file is no longer there. */
  missing: boolean;
  /** A small preview as a data URL, for an image that is there. */
  thumbnail?: string;
};

export type UserView = {
  id: string;
  text: string;
  attachments: AttachmentView[];
  /** The AI's write, edit or export_pdf changed files in this turn and they can be restored. */
  canRestoreFiles?: boolean;
};

/** What 還原檔案 did: absolute paths restored, and those left as they are with why. */
export type FileRestoreSummary = {
  restored: string[];
  skipped: { path: string; reason: string }[];
};

export type ChatItem =
  ({ role: "user" } & UserView) | ({ role: "assistant" } & AssistantView);

/** A hand-in the AI asked for, sent only when the student presses 確認繳交. */
export type SubmitRequest = {
  id: string;
  course: string;
  assignment: string;
  files: string[];
  comment: string;
};

/** A question Antigravity asks before it acts, answered with one of its own options. */
export type AgyPermission = {
  id: string;
  title: string;
  options: { id: string; name: string }[];
};

/**
 * An option of Antigravity's the student picks among: its model and thinking level, as it lists
 * them, or its 權限 (how much it does before asking). `value` is the student's pick, else agy's
 * own.
 */
export type AgyOption = {
  category: "model" | "thought_level" | "permission";
  value: string;
  options: { value: string; name: string; description?: string }[];
};

/** Antigravity's quota: how much of each limit is left, for each group of models. */
export type AgyQuota = {
  /** The account's plan, such as Google AI Pro, once agy has said. */
  plan: string | null;
  groups: {
    /** agy's name for the group, such as Gemini Models. */
    name: string;
    limits: {
      /** weekly, or 5h. */
      window: string;
      /** The part left, 0 to 1. */
      remaining: number;
      /** When it is full again (ISO 8601). */
      resetsAt: string | null;
    }[];
  }[];
};

export type AgentView = {
  conversationId: string | null;
  title: string;
  items: ChatItem[];
  running: boolean;
  /** US dollars spent on this conversation, every branch included. */
  costUsd: number;
  /** A problem outside any reply, such as a missing key. */
  error: string | null;
  /** Whether a Gemini API key is saved. */
  hasKey: boolean;
  /** The hand-in waiting for 確認繳交, if any. */
  submitRequest: SubmitRequest | null;
  /** Antigravity's question waiting for the student, if any. */
  agyPermission: AgyPermission | null;
  /** Antigravity's own options, while it is the model and has listed them. */
  agyOptions: AgyOption[];
  /** Antigravity is the model but this computer has no Antigravity CLI. */
  agyMissing: boolean;
  /** 安裝 Antigravity is running. */
  agyInstalling: boolean;
  /** Antigravity is the model and installed, but not signed in to Google. */
  agySignedOut: boolean;
  /** Google's sign-in link while 登入 Google waits for the code its page shows; else null. */
  agySignInUrl: string | null;
};

export type ConversationSummary = {
  id: string;
  title: string;
  modified: string;
};

export type AgentEvent =
  | { type: "view"; view: AgentView }
  /** The reply being written, until the next `view`. */
  | { type: "live"; message: AssistantView };

export type AiOptions = {
  hasKey: boolean;
  defaultSystemPrompt: string;
  canStoreKeys: boolean;
};
