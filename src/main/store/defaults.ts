import type { Data } from "../../shared/types";

const DEFAULT_CATEGORIES: [string, string][] = [
  ["課程", "#4f7cff"],
  ["社團", "#a259ff"],
  ["打工", "#ff8a3d"],
  ["讀書", "#1fb889"],
  ["其他", "#8a94a6"],
];

/** The default palette, also used for new 課程. */
export const DEFAULT_COLORS = DEFAULT_CATEGORIES.map(([, color]) => color);

export function defaultData(): Data {
  return {
    version: 1,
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
        model: "gemini-4-hydrogen",
        systemPrompt: null,
        thinking: "low",
      },
      workspaceRoot: null,
    },
  };
}
