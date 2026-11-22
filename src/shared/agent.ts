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

export type AssistantPart =
  | { type: "text" | "thinking"; text: string }
  | { type: "tool"; step: ToolStepView };

export type AssistantView = {
  id: string;
  parts: AssistantPart[];
  /** Why the reply failed, in Traditional Chinese. */
  error: string | null;
  /** The student pressed 停止. */
  stopped: boolean;
};

export type UserView = {
  id: string;
  text: string;
  /** Other versions of this message (from 編輯), oldest first. */
  branch: { index: number; count: number; ids: string[] } | null;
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
