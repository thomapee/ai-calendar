import { fireEvent, render, screen } from "@testing-library/react";
import type { AppState } from "../../shared/api";
import { App } from "./App";
import { fakeApi } from "./test-api";
import { localToday } from "./week/today";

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

test("the page switch moves between the week and the courses", async () => {
  window.api = fakeApi({ ...state, notice: null });
  render(<App />);
  await screen.findByText("便利商店打工");
  fireEvent.click(screen.getByRole("button", { name: "課程" }));
  expect(await screen.findByText("還沒有課程")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "週曆" }));
  expect(await screen.findByText("便利商店打工")).toBeInTheDocument();
});

test("Ctrl+Z also undoes on the course page", async () => {
  const api = fakeApi({ ...state, notice: null, canUndo: true });
  const undo = vi.spyOn(api, "undo");
  window.api = api;
  render(<App />);
  await screen.findByText("便利商店打工");
  fireEvent.click(screen.getByRole("button", { name: "課程" }));
  await screen.findByText("還沒有課程");
  fireEvent.keyDown(window, { key: "z", ctrlKey: true });
  expect(undo).toHaveBeenCalledTimes(1);
});
