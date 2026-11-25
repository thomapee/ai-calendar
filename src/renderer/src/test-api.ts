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
  provider: "Google Gemini",
};

export const testAiOptions: AiOptions = {
  providers: [
    { id: "google", name: "Google Gemini", hasKey: true },
    { id: "openai", name: "OpenAI", hasKey: false },
  ],
  models: [
    { provider: "google", id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
  ],
  defaultSystemPrompt: "預設提示詞",
  canStoreKeys: true,
};

export const testTronClassStatus: TronClassStatus = {
  configured: false,
  baseUrl: "",
  username: "",
  canStore: true,
  loggedIn: false,
  userName: null,
};

export const testTronClassCheck: TronClassCheckResult = {
  newCourses: [],
  linkedCourses: [],
  newAssignments: [],
  updatedAssignments: [],
  submitted: [],
  scheduledCourses: [],
  files: [],
  notices: [],
  errors: [],
};

/** A test `window.api` where every call succeeds; pass overrides for what a test checks. */
export function fakeApi(state: AppState, overrides: Partial<Api> = {}): Api {
  return {
    getState: () => Promise.resolve(state),
    appVersion: () => Promise.resolve("0.0.0"),
    onState: () => () => {},
    onAgent: () => () => {},
    onTronClassProgress: () => () => {},
    pathForFile: (file) => `C:\\dropped\\${file.name}`,
    addEvent: () => ok("id"),
    updateEvent: () => ok(undefined),
    deleteEvent: () => ok(undefined),
    addCategory: () => ok("id"),
    updateCategory: () => ok(undefined),
    deleteCategory: () => ok(undefined),
    updateSettings: () => ok(undefined),
    addCourse: () => ok("id"),
    updateCourse: () => ok(undefined),
    deleteCourse: () => ok(undefined),
    addClassTime: () => ok("id"),
    addAssignment: () => ok("id"),
    updateAssignment: () => ok(undefined),
    deleteAssignment: () => ok(undefined),
    addStep: () => ok("id"),
    updateStep: () => ok(undefined),
    deleteStep: () => ok(undefined),
    scheduleStep: () => ok("id"),
    relinkFolder: () => ok(false),
    chooseWorkspaceRoot: () => ok(false),
    resetWorkspaceRoot: () => ok(undefined),
    listFiles: () => ok({ folder: "C:\\f", missing: false, files: [] }),
    addFiles: () => ok([]),
    trashFile: () => ok(undefined),
    openFile: () => ok(undefined),
    openFolder: () => ok(undefined),
    ensureFolder: () => ok(undefined),
    agentView: () => ok(emptyAgentView),
    agentConversations: () => ok([]),
    agentNew: () => ok(undefined),
    agentOpen: () => ok(undefined),
    agentSend: () => ok(undefined),
    agentSaveAttachment: () => ok("C:\\saved\\pasted.png"),
    agentOpenAttachment: () => ok(undefined),
    agentEdit: () => ok(undefined),
    agentShowBranch: () => ok(undefined),
    agentRestoreFiles: () => ok({ restored: [], skipped: [] }),
    agentStop: () => ok(undefined),
    getAiOptions: () => ok(testAiOptions),
    setApiKey: () => ok(undefined),
    removeApiKey: () => ok(undefined),
    updateAiSettings: () => ok(undefined),
    getTronClassStatus: () => ok(testTronClassStatus),
    saveTronClassAccount: () => ok(testTronClassStatus),
    loginTronClass: () => ok(testTronClassStatus),
    removeTronClassAccount: () => ok(undefined),
    checkTronClass: () => ok(testTronClassCheck),
    submitToTronClass: () => ok("已繳交到 TronClass"),
    undo: () => ok(null),
    redo: () => ok(null),
    ...overrides,
  };
}
