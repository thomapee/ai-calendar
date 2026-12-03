import type { AgentView, AiOptions } from "../../shared/agent";
import type { Api, AppState, Result } from "../../shared/api";
import type {
  TronClassCheckResult,
  TronClassStatus,
} from "../../shared/tronclass";

const ok = <T>(value: T): Promise<Result<T>> =>
  Promise.resolve({ ok: true, value });

export const emptyAgentView: AgentView = {
  conversationId: null,
  title: "新對話",
  items: [],
  running: false,
  costUsd: 0,
  error: null,
  hasKey: true,
  submitRequest: null,
};

export const testAiOptions: AiOptions = {
  hasKey: true,
  models: [
    { id: "gemini-4-hydrogen", name: "Hydrogen（便宜）" },
    { id: "gemini-4-neon", name: "Neon（聰明）" },
  ],
  defaultSystemPrompt: "預設提示詞",
  canStoreKeys: true,
};

export const testTronClassStatus: TronClassStatus = {
  configured: false,
  username: "",
  canStore: true,
  loggedIn: false,
};

export const testTronClassCheck: TronClassCheckResult = {
  newCourses: [],
  linkedCourses: [],
  newAssignments: [],
  updatedAssignments: [],
  submitted: [],
  scheduledCourses: [],
  errors: [],
};

/** A test `window.api` where every call succeeds; pass overrides for what a test checks. */
export function fakeApi(state: AppState, overrides: Partial<Api> = {}): Api {
  return {
    getState: () => Promise.resolve(state),
    onState: () => () => {},
    onAgent: () => () => {},
    onTronClassProgress: () => () => {},
    onDownloadProgress: () => () => {},
    pathForFile: (file) => `C:\\dropped\\${file.name}`,
    addEvent: () => ok("id"),
    updateEvent: () => ok(undefined),
    deleteEvent: () => ok(undefined),
    updateSettings: () => ok(undefined),
    updateAssignment: () => ok(undefined),
    chooseWorkspaceRoot: () => ok(false),
    listFiles: () => ok({ folder: "C:\\f", files: [] }),
    addFiles: () => ok([]),
    trashFile: () => ok(undefined),
    openFile: () => ok(undefined),
    openFolder: () => ok(undefined),
    agentView: () => ok(emptyAgentView),
    agentConversations: () => ok([]),
    agentNew: () => ok(undefined),
    agentOpen: () => ok(undefined),
    agentSend: () => ok(undefined),
    agentSaveAttachment: () => ok("C:\\saved\\pasted.png"),
    agentOpenAttachment: () => ok(undefined),
    agentEdit: () => ok(undefined),
    agentRestoreFiles: () => ok({ restored: [], skipped: [] }),
    agentStop: () => ok(undefined),
    agentAnswerSubmit: () => ok(undefined),
    getAiOptions: () => ok(testAiOptions),
    setApiKey: () => ok(undefined),
    removeApiKey: () => ok(undefined),
    updateAiSettings: () => ok(undefined),
    getTronClassStatus: () => ok(testTronClassStatus),
    saveTronClassAccount: () => ok(testTronClassStatus),
    loginTronClass: () => ok(testTronClassStatus),
    removeTronClassAccount: () => ok(undefined),
    checkTronClass: () => ok(testTronClassCheck),
    downloadTronClass: () => ok({ files: [], errors: [] }),
    submitToTronClass: () => ok("已繳交到 TronClass"),
    clearAllData: () => ok(undefined),
    undo: () => ok(null),
    redo: () => ok(null),
    ...overrides,
  };
}
