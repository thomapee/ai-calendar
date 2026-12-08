import type { AppState } from "../../shared/api";
import type { Data } from "../../shared/types";

/** An app state for tests: the default settings, plus whatever the test adds. */
export function testState(data: Partial<Data> = {}): AppState {
  return {
    canUndo: false,
    canRedo: false,
    notice: null,
    data: {
      version: 6,
      tronclassSync: {
        deletedCourses: [],
        deletedHomeworks: [],
        classTimesPending: [],
      },
      events: [],
      courses: [],
      assignments: [],
      settings: {
        weekStartsOn: 1,
        dayStart: "08:00",
        dayEnd: "23:00",
        slotMinutes: 30,
        ai: {
          model: "gemini-4-hydrogen",
          systemPrompt: null,
          thinking: "low",
          agy: {},
        },
        workspaceRoot: null,
      },
      ...data,
    },
  };
}
