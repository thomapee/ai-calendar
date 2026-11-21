import type { IpcMain } from "electron";
import path from "node:path";
import type {
  AppState,
  AssignmentPatch,
  InvokeMethod,
  Result,
  StepPatch,
} from "../../shared/api";
import { CHANNELS } from "../../shared/api";
import type {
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
  updateStep,
} from "../actions";
import type { Disk } from "../courses";
import type { Files } from "../files";
import type { Store } from "../store";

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

type Patch = Partial<{ name: string; color: string }>;

/** Subfolder names a student may pick by mistake when asked for a 課程 or 作業 folder. */
const SUBFOLDERS = new Set(["教材", "附件", "產出"]);

export type HandlerDeps = {
  disk: Disk;
  /** Shows the folder dialog; null when cancelled. */
  pickFolder: () => Promise<string | null>;
};

/** One function per `Api` invoke method, working on `store` and the course folders. */
export function createHandlers(
  store: Store,
  notice: string | null,
  files: Files,
  { disk, pickFolder }: HandlerDeps,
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
    addEvent: (input: EventInput) => run(() => addEvent(store, input)),
    updateEvent: (id: string, patch: Partial<EventInput>, scope: Scope) =>
      run(() => updateEvent(store, id, patch, scope)),
    deleteEvent: (id: string, scope: Scope) =>
      run(() => deleteEvent(store, id, scope)),
    addCategory: (input: { name: string; color: string }) =>
      run(() => addCategory(store, input)),
    updateCategory: (id: string, patch: Patch) =>
      run(() => updateCategory(store, id, patch)),
    deleteCategory: (id: string) => run(() => deleteCategory(store, id)),
    updateSettings: (patch: WeekSettingsPatch) =>
      run(() => updateSettings(store, patch)),

    addCourse: (input: { name: string; color?: string }) =>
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

    undo: () => run(() => store.undo()),
    redo: () => run(() => store.redo()),
  } satisfies Record<InvokeMethod, (...args: never[]) => Promise<unknown>> & {
    state: () => AppState;
  };
}

export type Handlers = ReturnType<typeof createHandlers>;

export function registerHandlers(ipcMain: IpcMain, handlers: Handlers): void {
  for (const method of Object.keys(CHANNELS) as (keyof typeof CHANNELS)[]) {
    if (method === "state") continue;
    const fn = handlers[method] as (...args: unknown[]) => Promise<unknown>;
    ipcMain.handle(CHANNELS[method], (_event, ...args: unknown[]) =>
      fn(...args),
    );
  }
}
