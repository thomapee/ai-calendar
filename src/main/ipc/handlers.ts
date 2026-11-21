import type { IpcMain } from "electron";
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

/** One function per `Api` invoke method, working on `store` and the course folders. */
export function createHandlers(
  store: Store,
  notice: string | null,
  files: Files,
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
      run(() => addCourse(store, input)),
    updateCourse: (id: string, patch: Patch) =>
      run(() => updateCourse(store, id, patch)),
    deleteCourse: (id: string) => run(() => deleteCourse(store, id)),
    addClassTime: (
      courseId: string,
      input: { date: string; start: string; end: string },
    ) => run(() => addClassTime(store, courseId, input)),
    addAssignment: (
      courseId: string,
      input: { title: string; due?: string | null; description?: string },
    ) => run(() => addAssignment(store, courseId, input)),
    updateAssignment: (id: string, patch: AssignmentPatch) =>
      run(() => updateAssignment(store, id, patch)),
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
    relinkFolder: (kind: "課程" | "作業", id: string, absolutePath: string) =>
      run(() => relinkFolder(store, kind, id, absolutePath)),
    setWorkspaceRoot: (root: string | null) =>
      run(() => setWorkspaceRoot(store, root)),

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
    pickFolder: () => run(() => files.pickFolder()),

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
