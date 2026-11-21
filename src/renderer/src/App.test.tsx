import { fireEvent, render, screen } from "@testing-library/react";
import type { Api, AppState } from "../../shared/api";
import { App } from "./App";
import { localToday } from "./week/today";

function fakeApi(state: AppState): Api {
  const ok = () => Promise.resolve({ ok: true as const, value: undefined });
  return {
    getState: () => Promise.resolve(state),
    onState: () => () => {},
    addEvent: () => Promise.resolve({ ok: true, value: "id" }),
    updateEvent: ok,
    deleteEvent: ok,
    addCategory: () => Promise.resolve({ ok: true, value: "id" }),
    updateCategory: ok,
    deleteCategory: ok,
    updateSettings: ok,
    undo: () => Promise.resolve({ ok: true, value: null }),
    redo: () => Promise.resolve({ ok: true, value: null }),
  };
}

const state: AppState = {
  canUndo: false,
  canRedo: false,
  notice: "資料檔損毀，已另存為 data.broken-1.json 並重新開始",
  data: {
    version: 1,
    categories: [{ id: "c1", name: "打工", color: "#ff8a3d" }],
    events: [
      {
        id: "e1",
        title: "便利商店打工",
        categoryId: "c1",
        notes: "",
        date: localToday(),
        start: "10:00",
        end: "12:00",
        repeat: null,
        courseId: null,
        assignmentId: null,
        stepId: null,
      },
    ],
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
  },
};

test("the week shows today's 行程, the week controls and a one-time notice", async () => {
  window.api = fakeApi(state);
  render(<App />);
  expect(await screen.findByText("便利商店打工")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "今天" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "復原" })).toBeDisabled();
  expect(screen.getByText(/資料檔損毀/)).toBeInTheDocument();
});

test("Ctrl+Z undoes once; the key's auto-repeat is ignored", async () => {
  const api = fakeApi({ ...state, notice: null, canUndo: true });
  const undo = vi.spyOn(api, "undo");
  window.api = api;
  render(<App />);
  await screen.findByText("便利商店打工");
  fireEvent.keyDown(window, { key: "z", ctrlKey: true });
  fireEvent.keyDown(window, { key: "z", ctrlKey: true, repeat: true });
  fireEvent.keyDown(window, { key: "z", ctrlKey: true, repeat: true });
  expect(undo).toHaveBeenCalledTimes(1);
});
