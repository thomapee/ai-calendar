import { AUTO_MODEL } from "../../shared/agent";
import { PALETTE } from "../../shared/palette";
import type { Data } from "../../shared/types";

const DEFAULT_CATEGORIES: [string, string][] = [
  ["課程", PALETTE[0]],
  ["社團", PALETTE[1]],
  ["打工", PALETTE[2]],
  ["讀書", PALETTE[3]],
  ["其他", PALETTE[7]],
];

export function defaultData(): Data {
  return {
    version: 4,
    categories: DEFAULT_CATEGORIES.map(([name, color]) => ({
      id: crypto.randomUUID(),
      name,
      color,
    })),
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
        model: AUTO_MODEL,
        systemPrompt: null,
        thinking: "low",
      },
      workspaceRoot: null,
    },
    tronclassSync: { courses: [], homeworks: {}, scheduled: [] },
  };
}
