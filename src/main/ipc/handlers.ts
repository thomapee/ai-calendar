import type { IpcMain } from "electron";
import type { AppState, InvokeMethod, Result } from "../../shared/api";
import { CHANNELS } from "../../shared/api";
import type { EventInput, Scope, WeekSettingsPatch } from "../../shared/types";
import {
  ActionError,
  addCategory,
  addEvent,
  deleteCategory,
  deleteEvent,
  updateCategory,
  updateEvent,
  updateSettings,
} from "../actions";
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

/** One function per `Api` invoke method, working on `store`. */
export function createHandlers(store: Store, notice: string | null) {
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
    updateCategory: (
      id: string,
      patch: Partial<{ name: string; color: string }>,
    ) => run(() => updateCategory(store, id, patch)),
    deleteCategory: (id: string) => run(() => deleteCategory(store, id)),
    updateSettings: (patch: WeekSettingsPatch) =>
      run(() => updateSettings(store, patch)),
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
