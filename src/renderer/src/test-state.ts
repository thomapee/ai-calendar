import type { AppState } from "../../shared/api";
import type { Data } from "../../shared/types";

/** An app state for tests: the default 類別 and settings, plus whatever the test adds. */
export function testState(data: Partial<Data> = {}): AppState {
  return {
    canUndo: false,
    canRedo: false,
    notice: null,
    data: {
      version: 4,
      tronclassSync: { courses: [], homeworks: {}, scheduled: [] },
      categories: [{ id: "k-course", name: "課程", color: "#4f7cff" }],
      events: [],
      courses: [],
      assignments: [],
      settings: {
        weekStartsOn: 1,
        dayStart: "08:00",
        dayEnd: "23:00",
        slotMinutes: 30,
        ai: {
          provider: "google",
          model: "m",
          systemPrompt: null,
          thinking: "low",
        },
        workspaceRoot: null,
      },
      ...data,
    },
  };
}
