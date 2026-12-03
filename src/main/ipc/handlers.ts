import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { ZodError } from "zod";
import type {
  AppState,
  AssignmentPatch,
  InvokeMethod,
  Result,
} from "../../shared/api";
import { INVOKE_CHANNELS } from "../../shared/api";
import type { AiContext, AiOptions } from "../../shared/agent";
import type {
  TronClassInput,
  TronClassDownloadInput,
  TronClassSubmitInput,
} from "../../shared/tronclass";
import { checkProblem } from "../../shared/tronclass";
import {
  aiContextSchema,
  agentMessageSchema,
  agentTextSchema,
  attachmentPathSchema,
  attachmentPathsSchema,
  apiKeySchema,
  entryIdSchema,
  pastedInputSchema,
  tronClassInputSchema,
  tronClassDownloadSchema,
  tronClassSubmitSchema,
} from "../../shared/schema";
import type {
  AiSettings,
  EventInput,
  FileKind,
  FolderKind,
  Scope,
  WeekSettingsPatch,
} from "../../shared/types";
import {
  ActionError,
  BAD_INPUT,
  undoStep,
  addCategory,
  addEvent,
  deleteCategory,
  deleteEvent,
  setWorkspaceRoot,
  updateAssignment,
  updateCategory,
  updateEvent,
  updateSettings,
  updateAiSettings,
  parse,
} from "../actions";
import {
  DEFAULT_SYSTEM_PROMPT,
  AI_PROVIDER,
  type Agent,
  type Keys,
  type ModelRuntime,
} from "../agent";
import type { Files } from "../files";
import type { Store } from "../store";
import type {
  TronClass,
  TronClassCheck,
  TronClassDownload,
  TronClassSubmit,
} from "../tronclass";

const UNEXPECTED = "發生錯誤，請再試一次";

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    if (err instanceof ActionError) return { ok: false, error: err.message };
    // A change the data's own schema refuses: what was typed does not fit.
    if (err instanceof ZodError) return { ok: false, error: BAD_INPUT };
    console.error("Action failed:", err);
    return { ok: false, error: UNEXPECTED };
  }
}

type Patch = Partial<{ name: string }>;

export type HandlerDeps = {
  /** Shows the folder dialog; null when cancelled. */
  pickFolder: () => Promise<string | null>;
  agent: Pick<
    Agent,
    | "view"
    | "conversations"
    | "newConversation"
    | "open"
    | "send"
    | "saveAttachment"
    | "openAttachment"
    | "edit"
    | "showBranch"
    | "restoreFiles"
    | "stop"
    | "refresh"
  >;
  keys: Keys;
  runtime: () => Promise<ModelRuntime>;
  /** Whether this computer can encrypt keys (Electron safeStorage). */
  canStoreKeys: () => Promise<boolean>;
  /** University TronClass integration. */
  tronclass: Pick<
    TronClass,
    "status" | "saveAccount" | "login" | "clearAccount"
  >;
  /** 重新整理作業: brings TronClass courses and 作業 into the app without AI. */
  checkTronClass: TronClassCheck;
  /** 下載所有資料 and 下載教材. */
  downloadTronClass: TronClassDownload;
  /** 繳交到 TronClass: only from the student's click, never the AI. */
  submitToTronClass: TronClassSubmit;
  /** The app version (`app.getVersion()`). */
  version: string;
  /** 清空所有資料: deletes everything the app keeps and starts it again. */
  clearAllData: () => Promise<void>;
  /** Sends the window a new state, when there is a window. */
  push: (state: AppState) => void;
  /** The default 工作資料夾, for the folders 復原 and 重做 rename. */
  defaultRoot: string;
};

/** One function per `Api` invoke method, working on `store` and the course folders. */
export function createHandlers(
  store: Store,
  notice: string | null,
  files: Files,
  {
    pickFolder,
    agent,
    keys,
    runtime,
    canStoreKeys,
    tronclass,
    checkTronClass,
    downloadTronClass,
    submitToTronClass,
    version,
    clearAllData,
    push,
    defaultRoot,
  }: HandlerDeps,
) {
  let pending = notice;
  const state = (): AppState => ({
    data: store.data,
    canUndo: store.canUndo(),
    canRedo: store.canRedo(),
    notice: null,
  });
  /** A one-time message: shown now when the window is up, else when it first reads the state. */
  const tell = (message: string) => {
    pending = message;
    push({ ...state(), notice: message });
  };
  /** A 重新整理作業 no one clicked: like the button, it says something only when it fails. */
  const checkInBackground = (): void => {
    void run(() => checkTronClass()).then((r) => {
      const problem = r.ok ? checkProblem(r.value) : r.error;
      if (problem) tell(`TronClass 同步：${problem}`);
    });
  };
  /** Once signed in to TronClass, its courses and 作業 come in on their own, in the background. */
  const thenRefresh = async <T>(signIn: Promise<T>): Promise<T> => {
    const status = await signIn;
    checkInBackground();
    return status;
  };

  return {
    state,
    checkInBackground,
    getState: (): Promise<AppState> => {
      const s = { ...state(), notice: pending };
      pending = null;
      return Promise.resolve(s);
    },
    appVersion: (): Promise<string> => Promise.resolve(version),
    addEvent: (input: EventInput) => run(() => addEvent(store, input)),
    updateEvent: (id: string, patch: Partial<EventInput>, scope: Scope) =>
      run(async () => {
        await updateEvent(store, id, patch, scope);
      }),
    deleteEvent: (id: string, scope: Scope) =>
      run(() => deleteEvent(store, id, scope)),
    addCategory: (input: { name: string }) =>
      run(() => addCategory(store, input)),
    updateCategory: (id: string, patch: Patch) =>
      run(() => updateCategory(store, id, patch)),
    deleteCategory: (id: string) => run(() => deleteCategory(store, id)),
    updateSettings: (patch: WeekSettingsPatch) =>
      run(() => updateSettings(store, patch)),

    // The 課程 page only marks a 作業 handed in; everything else about it comes from TronClass
    // or the AI.
    updateAssignment: (id: string, patch: AssignmentPatch) =>
      run(() => updateAssignment(store, id, { status: patch.status })),
    chooseWorkspaceRoot: () =>
      run(async () => {
        const picked = await pickFolder();
        if (!picked) return false;
        await setWorkspaceRoot(store, picked);
        return true;
      }),
    resetWorkspaceRoot: () => run(() => setWorkspaceRoot(store, null)),

    listFiles: (kind: FileKind, id: string) =>
      run(() => files.listFiles(kind, id)),
    addFiles: (kind: FileKind, id: string, paths: string[]) =>
      run(() => files.addFiles(kind, id, paths)),
    trashFile: (kind: FileKind, id: string, name: string) =>
      run(() => files.trashFile(kind, id, name)),
    openFile: (kind: FileKind, id: string, name: string) =>
      run(() => files.openFile(kind, id, name)),
    openFolder: (kind: FolderKind, id: string) =>
      run(() => files.openFolder(kind, id)),

    agentView: () => run(() => agent.view()),
    agentConversations: () => run(() => agent.conversations()),
    agentNew: () => run(() => agent.newConversation()),
    agentOpen: (id: string) => run(() => agent.open(parse(entryIdSchema, id))),
    agentSend: (text: string, context?: AiContext, attachments?: string[]) =>
      run(() => {
        const paths =
          attachments === undefined
            ? []
            : parse(attachmentPathsSchema, attachments);
        return agent.send(
          parse(paths.length > 0 ? agentMessageSchema : agentTextSchema, text),
          context === undefined ? undefined : parse(aiContextSchema, context),
          paths,
        );
      }),
    agentSaveAttachment: (bytes: Uint8Array, name: string) =>
      run(() => {
        const input = parse(pastedInputSchema, { bytes, name });
        return agent.saveAttachment(input.bytes, input.name);
      }),
    agentOpenAttachment: (entryId: string, file: string) =>
      run(() =>
        agent.openAttachment(
          parse(entryIdSchema, entryId),
          parse(attachmentPathSchema, file),
        ),
      ),
    // The text may be empty; the agent refuses that when the message has no attachments.
    agentEdit: (entryId: string, text: string) =>
      run(() =>
        agent.edit(
          parse(entryIdSchema, entryId),
          parse(agentMessageSchema, text),
        ),
      ),
    agentShowBranch: (entryId: string) =>
      run(() => agent.showBranch(parse(entryIdSchema, entryId))),
    agentRestoreFiles: (entryId: string) =>
      run(() => agent.restoreFiles(parse(entryIdSchema, entryId))),
    agentStop: () => run(() => agent.stop()),
    getAiOptions: () =>
      run(async (): Promise<AiOptions> => {
        const models = (await runtime())
          .getModels(AI_PROVIDER)
          .map((m) => ({ id: m.id, name: m.name }));
        // A chosen model no longer listed still shows, so the choice is not silently changed.
        const chosen = store.data.settings.ai.model;
        if (!models.some((m) => m.id === chosen))
          models.unshift({ id: chosen, name: chosen });
        return {
          hasKey: await keys.has(),
          models,
          defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
          canStoreKeys: await canStoreKeys(),
        };
      }),
    setApiKey: (key: string) =>
      run(async () => {
        await keys.set(parse(apiKeySchema, key));
        await agent.refresh();
      }),
    removeApiKey: () =>
      run(async () => {
        await keys.remove();
        await agent.refresh();
      }),
    updateAiSettings: (patch: Partial<AiSettings>) =>
      run(async () => {
        await updateAiSettings(store, patch);
        await agent.refresh();
      }),

    getTronClassStatus: (probe?: boolean) =>
      run(() => tronclass.status(probe !== false)),
    saveTronClassAccount: (input: TronClassInput) =>
      run(() =>
        thenRefresh(tronclass.saveAccount(parse(tronClassInputSchema, input))),
      ),
    loginTronClass: () => run(() => thenRefresh(tronclass.login())),
    removeTronClassAccount: () => run(() => tronclass.clearAccount()),
    checkTronClass: () => run(() => checkTronClass()),
    downloadTronClass: (input: TronClassDownloadInput) =>
      run(() => downloadTronClass(parse(tronClassDownloadSchema, input))),
    submitToTronClass: (input: TronClassSubmitInput) =>
      run(() => submitToTronClass(parse(tronClassSubmitSchema, input))),

    clearAllData: () => run(() => clearAllData()),

    undo: () => run(() => undoStep(store, "undo", defaultRoot)),
    redo: () => run(() => undoStep(store, "redo", defaultRoot)),
  } satisfies Record<InvokeMethod, (...args: never[]) => Promise<unknown>> & {
    state: () => AppState;
    checkInBackground: () => void;
  };
}

export type Handlers = ReturnType<typeof createHandlers>;

/**
 * Registers one `ipcMain.handle` per invoke channel. A call from anything `trusted` refuses (a
 * frame other than the app's own page) is rejected before it reaches a handler.
 */
export function registerHandlers(
  ipcMain: IpcMain,
  handlers: Handlers,
  trusted: (event: IpcMainInvokeEvent) => boolean,
): void {
  for (const method of Object.keys(INVOKE_CHANNELS) as InvokeMethod[]) {
    const fn = handlers[method] as (...args: unknown[]) => Promise<unknown>;
    ipcMain.handle(INVOKE_CHANNELS[method], (event, ...args: unknown[]) => {
      if (!trusted(event))
        throw new Error(
          `Refused IPC from ${event.senderFrame?.url ?? "a closed frame"}`,
        );
      return fn(...args);
    });
  }
}
