import { DEFAULT_MODEL } from "../../shared/agent";
import type { Data } from "../../shared/types";

export function defaultData(): Data {
  return {
    version: 6,
    events: [],
    courses: [],
    assignments: [],
    settings: {
      weekStartsOn: 1,
      dayStart: "08:00",
      dayEnd: "23:00",
      slotMinutes: 30,
      ai: {
        model: DEFAULT_MODEL,
        systemPrompt: null,
        thinking: "low",
        agy: {},
      },
      workspaceRoot: null,
    },
    tronclassSync: {
      deletedCourses: [],
      deletedHomeworks: [],
      classTimesPending: [],
    },
  };
}
