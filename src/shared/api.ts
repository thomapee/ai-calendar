import type { Data, EventInput, Scope, WeekSettingsPatch } from "./types";

export type Result<T = void> =
  { ok: true; value: T } | { ok: false; error: string };

export type AppState = {
  data: Data;
  canUndo: boolean;
  canRedo: boolean;
  /** A one-time message, such as a recovered data file. */
  notice: string | null;
};

/** Everything the renderer can ask of the main process (`window.api`). */
export interface Api {
  getState(): Promise<AppState>;
  addEvent(input: EventInput): Promise<Result<string>>;
  updateEvent(
    id: string,
    patch: Partial<EventInput>,
    scope: Scope,
  ): Promise<Result>;
  deleteEvent(id: string, scope: Scope): Promise<Result>;
  addCategory(input: { name: string; color: string }): Promise<Result<string>>;
  updateCategory(
    id: string,
    patch: Partial<{ name: string; color: string }>,
  ): Promise<Result>;
  deleteCategory(id: string): Promise<Result>;
  updateSettings(patch: WeekSettingsPatch): Promise<Result>;
  undo(): Promise<Result<string | null>>;
  redo(): Promise<Result<string | null>>;
  onState(cb: (state: AppState) => void): () => void;
}

export type InvokeMethod = Exclude<keyof Api, "onState">;

export const CHANNELS: Record<InvokeMethod, string> & { state: string } = {
  getState: "app:getState",
  addEvent: "app:addEvent",
  updateEvent: "app:updateEvent",
  deleteEvent: "app:deleteEvent",
  addCategory: "app:addCategory",
  updateCategory: "app:updateCategory",
  deleteCategory: "app:deleteCategory",
  updateSettings: "app:updateSettings",
  undo: "app:undo",
  redo: "app:redo",
  state: "app:state",
};
