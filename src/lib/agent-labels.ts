import type {
  AgentEntry,
  AgentToolKind,
  AgentTurn,
  RefuseReason,
} from "./desktop-bridge";

// Every string the AI 代理 chat shows for a code main sends (docs/glossary.md terms only).

const KIND_LABELS: Partial<Record<AgentToolKind, string>> = {
  read: "讀取檔案",
  edit: "寫入檔案",
  delete: "刪除檔案",
  move: "移動檔案",
  search: "搜尋",
  execute: "執行指令",
  fetch: "讀取網頁",
  think: "思考",
};

const PLANNER_LABELS: Record<string, string> = {
  get_today: "查看今天",
  get_week: "查看日曆",
  list_inbox: "查看待安排",
  get_item: "查看事項",
  find_free_slots: "找空檔",
  create_item_draft: "建立草稿",
  split_item_draft: "拆成步驟",
  complete_step: "標記步驟完成",
  propose_changes: "提出日曆變更",
};

const OTHER = "使用工具";

/** A tool row's name: the planner tool's, else the kind's, else 使用工具. Never Gemini's title. */
export function toolLabel(e: {
  kind: AgentToolKind;
  plannerTool: string | null;
}): string {
  if (e.plannerTool !== null)
    return Object.hasOwn(PLANNER_LABELS, e.plannerTool)
      ? PLANNER_LABELS[e.plannerTool]!
      : OTHER;
  return (Object.hasOwn(KIND_LABELS, e.kind) && KIND_LABELS[e.kind]) || OTHER;
}

type ToolStatus = Extract<AgentEntry, { type: "tool" }>["status"];

export function toolSuffix(status: ToolStatus): string {
  switch (status) {
    case "running":
      return "…";
    case "failed":
      return "（失敗）";
    case "refused":
      return "（已拒絕）";
    case "done":
      return "";
  }
}

const REFUSE_LABELS: Record<RefuseReason, string> = {
  protected: "會動到 AI日曆 自己的檔案",
  "agent-config": "AI 代理的設定檔不能寫入",
  outside: "只能存到工作區、桌面、文件或下載資料夾",
  install: "AI 代理不安裝程式",
  system: "會改動系統設定",
  "download-run": "會下載並執行程式",
  subexpression: "AI 代理無法執行含 $(…) 的指令",
  "recursive-delete": "會刪除工作區以外的資料夾",
  "too-long": "指令太長，無法讓你確認",
  unsupported: "不支援的動作",
};

export function refuseLabel(reason: RefuseReason): string {
  return REFUSE_LABELS[reason] ?? REFUSE_LABELS.unsupported;
}

type Phase = Extract<AgentTurn, { state: "running" }>["phase"];

/** The running turn's line; `working` reads as thinking, the tool rows show the rest. */
export function phaseLabel(phase: Phase, elapsedS: number): string {
  switch (phase) {
    case "preparing-command":
      return `準備執行指令…（${elapsedS} 秒）`;
    case "waiting-for-you":
      return "等你決定…";
    case "thinking":
    case "working":
      return `思考中…（${elapsedS} 秒）`;
  }
}

type NoticeCode = Extract<AgentEntry, { type: "notice" }>["code"];
const NOTICE_LABELS: Record<NoticeCode, string> = {
  restarted: "AI 代理重新啟動了，它不記得之前的對話。",
  quarantined:
    "工作區裡的 .gemini 設定資料夾可能讓程式自動執行，已移到 AI日曆 的隔離資料夾。",
  cancelled: "已停止",
};

export function noticeLabel(code: NoticeCode): string {
  return NOTICE_LABELS[code];
}

export type AgentErrorCode = Extract<AgentEntry, { type: "error" }>["code"];
const ERROR_LABELS: Record<AgentErrorCode, string> = {
  bad_key: "Gemini API 金鑰無效",
  no_credit: "Gemini API 額度已用完，請到 Google AI Studio 確認帳單",
  no_key: "尚未設定 Gemini API 金鑰",
  unavailable: "AI 暫時無法回應，請稍後再試",
  quarantine_failed:
    "工作區裡的 .gemini 資料夾無法移開，請先把它移出「AI日曆工作區」再試一次。",
};

export function errorLabel(code: AgentErrorCode): string {
  return ERROR_LABELS[code];
}
