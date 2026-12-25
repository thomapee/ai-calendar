import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AppState } from "../../shared/api";
import { App } from "./App";
import { fakeApi } from "./test-api";
import { localToday } from "../../shared/calendar";

const state: AppState = {
  canUndo: false,
  canRedo: false,
  notice: "資料檔損毀，已另存為 data.broken-1.json 並重新開始",
  data: {
    version: 6,
    tronclassSync: {
      deletedCourses: [],
      deletedHomeworks: [],
      classTimesPending: [],
    },
    events: [
      {
        id: "e1",
        title: "便利商店打工",
        notes: "",
        date: localToday(),
        start: "10:00",
        end: "12:00",
        repeat: null,
        courseId: null,
        assignmentId: null,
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
        model: "gemini-4-hydrogen",
        systemPrompt: null,
        thinking: "low",
        agy: {},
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

test("Ctrl+Z does nothing in 設定, which hides what it would change", async () => {
  const api = fakeApi({ ...state, notice: null, canUndo: true });
  const undo = vi.spyOn(api, "undo");
  window.api = api;
  render(<App />);
  await screen.findByText("便利商店打工");
  fireEvent.click(screen.getByRole("button", { name: "設定" }));
  fireEvent.keyDown(window, { key: "z", ctrlKey: true });
  expect(undo).not.toHaveBeenCalled();
});

test("two undos with the same text: the second toast gets its own 4 seconds", async () => {
  window.api = fakeApi(
    { ...state, notice: null, canUndo: true },
    { undo: () => Promise.resolve({ ok: true, value: "新增行程" }) },
  );
  render(<App />);
  await screen.findByText("便利商店打工");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const undo = async () => {
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      await act(async () => {});
    };
    await undo();
    expect(screen.getByRole("status")).toHaveTextContent("已復原：新增行程");
    act(() => void vi.advanceTimersByTime(3000));
    await undo();
    act(() => void vi.advanceTimersByTime(3000));
    expect(screen.getByRole("status")).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.queryByRole("status")).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("a failed save in the 行程 editor shows there and leaves the toast alone", async () => {
  window.api = fakeApi(
    { ...state, notice: null, canUndo: true },
    {
      undo: () => Promise.resolve({ ok: true, value: "新增行程" }),
      updateEvent: () =>
        Promise.resolve({ ok: false, error: "結束時間要晚於開始時間" }),
    },
  );
  render(<App />);
  const block = await screen.findByRole("button", { name: /便利商店打工/ });
  fireEvent.keyDown(window, { key: "z", ctrlKey: true });
  expect(await screen.findByRole("status")).toHaveTextContent("已復原");
  fireEvent.keyDown(block, { key: "Enter" });
  await userEvent.type(await screen.findByLabelText("標題"), "！");
  await userEvent.click(screen.getByRole("button", { name: "儲存" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "結束時間要晚於開始時間",
  );
  expect(screen.getByRole("status")).toHaveTextContent("已復原");
});
