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
  range?: { date: string; start: string; end: string };
};

/** The model id stored for 「自動（建議）」: a cheap model first, the strong one once a message is complex. */
export const AUTO_MODEL = "auto";

/** What the chat calls each of the AI's app tools. */
export const APP_TOOL_LABELS: Record<string, string> = {
  read_calendar: "查看行程",
  read_courses: "查看課程",
  read_course: "查看課程內容",
  read_document: "讀取文件",
  summarize_files: "摘要檔案",
  add_event: "新增行程",
  update_event: "修改行程",
  delete_event: "刪除行程",
  add_course: "新增課程",
  update_course: "修改課程",
  delete_course: "刪除課程",
  add_assignment: "新增作業",
  update_assignment: "修改作業",
  delete_assignment: "刪除作業",
  add_steps: "新增步驟",
  update_step: "修改步驟",
  delete_step: "刪除步驟",
  schedule_step: "安排步驟",
  export_pdf: "匯出 PDF",
  tronclass_overview: "查看 TronClass 總覽",
  tronclass_course: "查看 TronClass 課程",
  tronclass_download: "下載 TronClass 檔案",
  tronclass_check: "檢查 TronClass",
  tronclass_submit: "繳交到 TronClass",
};

/** What Google's search gave one message of a reply: kept on the saved message. */
export type Grounding = {
  sources: { title: string; uri: string }[];
  /** Google's search suggestions as HTML, to be shown with the sources. */
  suggestionsHtml?: string;
};

export type AssistantPart =
  | { type: "text" | "thinking" | "notice"; text: string }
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
  /** Other versions of this message (from 編輯), oldest first. */
  branch: { index: number; count: number; ids: string[] } | null;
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

export type AgentView = {
  conversationId: string | null;
  title: string;
  items: ChatItem[];
  running: boolean;
  /** US dollars spent on this conversation, every branch included. */
  costUsd: number;
  /** A problem outside any reply, such as a missing key. */
  error: string | null;
  /** Whether the chosen provider has a key. */
  hasKey: boolean;
  /** The chosen provider's name, such as Google Gemini. */
  provider: string;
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
  providers: { id: string; name: string; hasKey: boolean }[];
  models: { provider: string; id: string; name: string }[];
  defaultSystemPrompt: string;
  canStoreKeys: boolean;
};
