import type {
  AgentEvent,
  AgentView,
  AiContext,
  AiOptions,
  ConversationSummary,
  FileRestoreSummary,
} from "./agent";
import type {
  TronClassCheckResult,
  TronClassDownloadInput,
  TronClassDownloadProgress,
  TronClassDownloadResult,
  TronClassInput,
  TronClassProgress,
  TronClassStatus,
  TronClassSubmitInput,
} from "./tronclass";
import type {
  AiSettings,
  Assignment,
  Data,
  EventInput,
  FileKind,
  FileListing,
  FolderKind,
  Scope,
  WeekSettingsPatch,
} from "./types";

export type Result<T = void> =
  { ok: true; value: T } | { ok: false; error: string };

export type AppState = {
  data: Data;
  canUndo: boolean;
  canRedo: boolean;
  /** A one-time message, such as a recovered data file. */
  notice: string | null;
};

export type AssignmentPatch = Partial<Pick<Assignment, "status">>;

/** Everything the renderer can ask of the main process (`window.api`). */
export interface Api {
  getState(): Promise<AppState>;
  /** The installed app version, such as "0.1.0". */
  appVersion(): Promise<string>;
  addEvent(input: EventInput): Promise<Result<string>>;
  updateEvent(
    id: string,
    patch: Partial<EventInput>,
    scope: Scope,
  ): Promise<Result>;
  deleteEvent(id: string, scope: Scope): Promise<Result>;
  addCategory(input: { name: string }): Promise<Result<string>>;
  updateCategory(id: string, patch: Partial<{ name: string }>): Promise<Result>;
  deleteCategory(id: string): Promise<Result>;
  updateSettings(patch: WeekSettingsPatch): Promise<Result>;

  updateAssignment(id: string, patch: AssignmentPatch): Promise<Result>;
  /** The student picks a new 工作資料夾 in a dialog; false when cancelled. */
  chooseWorkspaceRoot(): Promise<Result<boolean>>;
  resetWorkspaceRoot(): Promise<Result>;

  listFiles(kind: FileKind, id: string): Promise<Result<FileListing>>;
  addFiles(
    kind: FileKind,
    id: string,
    paths: string[],
  ): Promise<Result<string[]>>;
  trashFile(kind: FileKind, id: string, name: string): Promise<Result>;
  openFile(kind: FileKind, id: string, name: string): Promise<Result>;
  openFolder(kind: FolderKind, id: string): Promise<Result>;

  agentView(): Promise<Result<AgentView>>;
  agentConversations(): Promise<Result<ConversationSummary[]>>;
  agentNew(): Promise<Result>;
  agentOpen(id: string): Promise<Result>;
  /**
   * Starts a run, or steers the one in progress. Goes with what the student is looking at (a
   * 作業, a 時段) and the absolute paths of the files attached; with files the text may be empty.
   */
  agentSend(
    text: string,
    context?: AiContext,
    attachments?: string[],
  ): Promise<Result>;
  /** Saves pasted data that has no file (a screenshot); the result is the saved file's path. */
  agentSaveAttachment(bytes: Uint8Array, name: string): Promise<Result<string>>;
  /** Opens a file in its default app; only one that the message `entryId` carries. */
  agentOpenAttachment(entryId: string, path: string): Promise<Result>;
  /** Replaces an earlier message (keeping its attachments) and answers again as a new branch. */
  agentEdit(entryId: string, text: string): Promise<Result>;
  /** Shows another version of a message (‹ ›). */
  agentShowBranch(entryId: string): Promise<Result>;
  /** 還原檔案: puts back the files the AI changed from this message's turn on. */
  agentRestoreFiles(entryId: string): Promise<Result<FileRestoreSummary>>;
  agentStop(): Promise<Result>;
  getAiOptions(): Promise<Result<AiOptions>>;
  setApiKey(key: string): Promise<Result>;
  removeApiKey(): Promise<Result>;
  updateAiSettings(patch: Partial<AiSettings>): Promise<Result>;

  /** With `probe` false, answers at once without asking TronClass whether it is signed in. */
  getTronClassStatus(probe?: boolean): Promise<Result<TronClassStatus>>;
  saveTronClassAccount(input: TronClassInput): Promise<Result<TronClassStatus>>;
  loginTronClass(): Promise<Result<TronClassStatus>>;
  removeTronClassAccount(): Promise<Result>;
  /** 重新整理作業: brings the current semester's courses and 作業 into the app, without AI. */
  checkTronClass(): Promise<Result<TronClassCheckResult>>;
  downloadTronClass(
    input: TronClassDownloadInput,
  ): Promise<Result<TronClassDownloadResult>>;
  /** 繳交到 TronClass: hands in files from a linked 作業's 產出; resolves to a short summary. */
  submitToTronClass(input: TronClassSubmitInput): Promise<Result<string>>;

  /** 清空所有資料: the folders go to the Recycle Bin, the rest is deleted, the app restarts. */
  clearAllData(): Promise<Result>;
  undo(): Promise<Result<string | null>>;
  redo(): Promise<Result<string | null>>;
  onState(cb: (state: AppState) => void): () => void;
  onAgent(cb: (event: AgentEvent) => void): () => void;
  /** How far a running 重新整理作業 is. */
  onTronClassProgress(cb: (progress: TronClassProgress) => void): () => void;
  /** How far each running 下載 is. */
  onDownloadProgress(
    cb: (progress: TronClassDownloadProgress) => void,
  ): () => void;
  /** The disk path of a file dropped on the window. */
  pathForFile(file: File): string;
}

export type InvokeMethod = Exclude<
  keyof Api,
  | "onState"
  | "onAgent"
  | "onTronClassProgress"
  | "onDownloadProgress"
  | "pathForFile"
>;

const methods = [
  "getState",
  "appVersion",
  "addEvent",
  "updateEvent",
  "deleteEvent",
  "addCategory",
  "updateCategory",
  "deleteCategory",
  "updateSettings",
  "updateAssignment",
  "chooseWorkspaceRoot",
  "resetWorkspaceRoot",
  "listFiles",
  "addFiles",
  "trashFile",
  "openFile",
  "openFolder",
  "agentView",
  "agentConversations",
  "agentNew",
  "agentOpen",
  "agentSend",
  "agentSaveAttachment",
  "agentOpenAttachment",
  "agentEdit",
  "agentShowBranch",
  "agentRestoreFiles",
  "agentStop",
  "getAiOptions",
  "setApiKey",
  "removeApiKey",
  "updateAiSettings",
  "getTronClassStatus",
  "saveTronClassAccount",
  "loginTronClass",
  "removeTronClassAccount",
  "checkTronClass",
  "downloadTronClass",
  "submitToTronClass",
  "clearAllData",
  "undo",
  "redo",
] as const satisfies readonly InvokeMethod[];

// Fails to compile when an invoke method is missing from `methods`.
type Missing = Exclude<InvokeMethod, (typeof methods)[number]>;
const complete: Missing extends never ? true : never = true;
void complete;

export const INVOKE_CHANNELS = Object.fromEntries(
  methods.map((m) => [m, `app:${m}`]),
) as Record<InvokeMethod, string>;

/** Main-to-renderer events. */
export const EVENT_CHANNELS = {
  state: "app:state",
  agent: "agent:event",
  tronclass: "tronclass:progress",
  download: "tronclass:download",
};
