import type { Api, AppState, Result } from "../../shared/api";

const ok = <T>(value: T): Promise<Result<T>> =>
  Promise.resolve({ ok: true, value });

/** A test `window.api` where every call succeeds; pass overrides for what a test checks. */
export function fakeApi(state: AppState, overrides: Partial<Api> = {}): Api {
  return {
    getState: () => Promise.resolve(state),
    onState: () => () => {},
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
    undo: () => ok(null),
    redo: () => ok(null),
    ...overrides,
  };
}
