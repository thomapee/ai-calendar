import type { IpcMain, IpcMainInvokeEvent } from "electron";
import path from "node:path";
import type {
  AppState,
  AssignmentPatch,
  InvokeMethod,
  Result,
  StepPatch,
} from "../../shared/api";
import { INVOKE_CHANNELS } from "../../shared/api";
import type { AiContext, AiOptions } from "../../shared/agent";
import type {
  TronClassInput,
  TronClassSubmitInput,
} from "../../shared/tronclass";
import {
  aiContextSchema,
  agentMessageSchema,
  agentTextSchema,
  attachmentPathSchema,
  attachmentPathsSchema,
  apiKeySchema,
  entryIdSchema,
  idSchema,
  pastedInputSchema,
  providerSchema,
  relinkInputSchema,
  tronClassInputSchema,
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
  addAssignment,
  addCategory,
  addClassTime,
  addCourse,
  addEvent,
  addStep,
  deleteAssignment,
  deleteCategory,
  deleteCourse,
  deleteEvent,
  deleteStep,
  relinkFolder,
  scheduleStep,
  setWorkspaceRoot,
  updateAssignment,
  updateCategory,
  updateCourse,
  updateEvent,
  updateSettings,
  updateAiSettings,
  parse,
  updateStep,
} from "../actions";
import {
  DEFAULT_SYSTEM_PROMPT,
  KEY_PROVIDERS,
  type Agent,
  type Keys,
  type ModelRuntime,
  GOOGLE_ROUTING,
} from "../agent";
import { AUTO_MODEL } from "../../shared/agent";
import type { Disk } from "../courses";
import type { Files } from "../files";
import type { Store } from "../store";
import type { TronClass, TronClassCheck, TronClassSubmit } from "../tronclass";

const UNEXPECTED = "發生錯誤，請再試一次";

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    if (err instanceof ActionError) return { ok: false, error: err.message };
    console.error("Action failed:", err);
    return { ok: false, error: UNEXPECTED };
  }
}

type Patch = Partial<{ name: string }>;

/** Subfolder names a student may pick by mistake when asked for a 課程 or 作業 folder. */
const SUBFOLDERS = new Set(["教材", "附件", "產出"]);

export type HandlerDeps = {
  disk: Disk;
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
  /** 檢查 TronClass: brings TronClass into the app without AI. */
  checkTronClass: TronClassCheck;
  /** 繳交到 TronClass: only from the student's click, never the AI. */
  submitToTronClass: TronClassSubmit;
  /** The app version (`app.getVersion()`). */
  version: string;
};

/** One function per `Api` invoke method, working on `store` and the course folders. */
export function createHandlers(
  store: Store,
  notice: string | null,
  files: Files,
  {
    disk,
    pickFolder,
    agent,
    keys,
    runtime,
    canStoreKeys,
    tronclass,
    checkTronClass,
    submitToTronClass,
    version,
  }: HandlerDeps,
) {
  let pending = notice;
  const state = (): AppState => ({
    data: store.data,
    canUndo: store.canUndo(),
    canRedo: store.canRedo(),
    notice: null,
  });

  return {
    state,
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

    addCourse: (input: { name: string }) =>
      run(() => addCourse(store, input, disk)),
    updateCourse: (id: string, patch: Patch) =>
      run(() => updateCourse(store, id, patch, disk)),
    deleteCourse: (id: string) => run(() => deleteCourse(store, id)),
    addClassTime: (
      courseId: string,
      input: { date: string; start: string; end: string },
    ) => run(() => addClassTime(store, courseId, input)),
    addAssignment: (
      courseId: string,
      input: { title: string; due?: string | null; description?: string },
    ) => run(() => addAssignment(store, courseId, input, disk)),
    updateAssignment: (id: string, patch: AssignmentPatch) =>
      run(() => updateAssignment(store, id, patch, disk)),
    deleteAssignment: (id: string) => run(() => deleteAssignment(store, id)),
    addStep: (
      assignmentId: string,
      input: { title: string; minutes?: number | null },
    ) => run(() => addStep(store, assignmentId, input)),
    updateStep: (id: string, patch: StepPatch) =>
      run(() => updateStep(store, id, patch)),
    deleteStep: (id: string) => run(() => deleteStep(store, id)),
    scheduleStep: (id: string, input: { date: string; start: string }) =>
      run(() => scheduleStep(store, id, input)),
    relinkFolder: (kind: "課程" | "作業", id: string) =>
      run(async () => {
        parse(relinkInputSchema.shape.kind, kind);
        parse(idSchema, id);
        let picked = await pickFolder();
        if (!picked) return false;
        // Picking the 教材 (or 附件, 產出) folder itself means its parent.
        if (SUBFOLDERS.has(path.basename(picked)))
          picked = path.dirname(picked);
        await relinkFolder(store, kind, id, picked);
        return true;
      }),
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
    ensureFolder: (kind: "課程" | "作業", id: string) =>
      run(() => files.ensureFolder(kind, id)),

    agentView: () => run(() => agent.view()),
    agentConversations: () => run(() => agent.conversations()),
    agentNew: () => run(() => agent.newConversation()),
    agentOpen: (id: string) => run(() => agent.open(parse(entryIdSchema, id))),
    agentSend: (text: string, context?: AiContext, attachments?: string[]) =>
      run(() => {
        const files =
          attachments === undefined
            ? []
            : parse(attachmentPathsSchema, attachments);
        return agent.send(
          parse(files.length > 0 ? agentMessageSchema : agentTextSchema, text),
          context === undefined ? undefined : parse(aiContextSchema, context),
          files,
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
        const status = await keys.status();
        const models = await runtime();
        const chosen = store.data.settings.ai;
        const list: AiOptions["models"] = KEY_PROVIDERS.filter(
          (p) => status[p.id],
        ).flatMap((p) =>
          models
            .getModels(p.id)
            .map((m) => ({ provider: p.id, id: m.id, name: m.name })),
        );
        // 「自動（建議）」 comes first among Google's models.
        const google = list.findIndex(
          (m) => m.provider === GOOGLE_ROUTING.provider,
        );
        if (google >= 0)
          list.splice(google, 0, {
            provider: GOOGLE_ROUTING.provider,
            id: AUTO_MODEL,
            name: "自動（建議）",
          });
        if (
          !list.some(
            (m) => m.provider === chosen.provider && m.id === chosen.model,
          )
        )
          list.unshift({
            provider: chosen.provider,
            id: chosen.model,
            name:
              (chosen.model === AUTO_MODEL
                ? "自動（建議）"
                : models.getModel(chosen.provider, chosen.model)?.name) ??
              chosen.model,
          });
        return {
          providers: KEY_PROVIDERS.map((p) => ({
            id: p.id,
            name: p.name,
            hasKey: status[p.id] === true,
          })),
          models: list,
          defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
          canStoreKeys: await canStoreKeys(),
        };
      }),
    setApiKey: (provider: string, key: string) =>
      run(async () => {
        await keys.set(
          parse(providerSchema, provider),
          parse(apiKeySchema, key),
        );
        await agent.refresh();
      }),
    removeApiKey: (provider: string) =>
      run(async () => {
        await keys.remove(parse(providerSchema, provider));
        await agent.refresh();
      }),
    updateAiSettings: (patch: Partial<AiSettings>) =>
      run(async () => {
        await updateAiSettings(store, patch);
        await agent.refresh();
      }),

    getTronClassStatus: () => run(() => tronclass.status()),
    saveTronClassAccount: (input: TronClassInput) =>
      run(() => tronclass.saveAccount(parse(tronClassInputSchema, input))),
    loginTronClass: () => run(() => tronclass.login()),
    removeTronClassAccount: () => run(() => tronclass.clearAccount()),
    checkTronClass: () => run(() => checkTronClass()),
    submitToTronClass: (input: TronClassSubmitInput) =>
      run(() => submitToTronClass(parse(tronClassSubmitSchema, input))),

    undo: () => run(() => store.undo()),
    redo: () => run(() => store.redo()),
  } satisfies Record<InvokeMethod, (...args: never[]) => Promise<unknown>> & {
    state: () => AppState;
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
