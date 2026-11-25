import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import type { Data } from "../../../shared/types";
import { WeekView, type GridHandle } from "./WeekView";

const data: Data = {
  version: 4,
  tronclassSync: { courses: [], homeworks: {}, scheduled: [] },
  categories: [],
  events: [],
  courses: [],
  assignments: [],
  settings: {
    weekStartsOn: 1,
    dayStart: "08:00",
    dayEnd: "23:00",
    slotMinutes: 30,
    ai: { provider: "google", model: "m", systemPrompt: null, thinking: "low" },
    workspaceRoot: null,
  },
};

test("a cancelled pointer ends the drag without creating a 行程", () => {
  const onCreate = vi.fn();
  render(
    <WeekView
      data={data}
      weekStart="2026-11-16"
      today="2026-11-18"
      now={600}
      onCreate={onCreate}
      onOpen={vi.fn()}
      onMove={vi.fn()}
      onResize={vi.fn()}
      preview={null}
    />,
  );
  const day = screen.getByTestId("day-2026-11-18");
  fireEvent.pointerDown(day, { button: 0, clientY: 100 });
  fireEvent.pointerCancel(window);
  fireEvent.pointerUp(window, { clientY: 200 });
  expect(onCreate).not.toHaveBeenCalled();

  fireEvent.pointerDown(day, { button: 0, clientY: 100 });
  fireEvent.pointerUp(window, { clientY: 200 });
  expect(onCreate).toHaveBeenCalledTimes(1);
});

test("an unfinished 作業 due this week shows a marker that opens it", () => {
  const onOpenAssignment = vi.fn();
  render(
    <WeekView
      data={{
        ...data,
        assignments: [
          {
            id: "a1",
            courseId: "c1",
            title: "期中報告",
            due: "2026-11-20T23:59",
            description: "",
            status: "未完成",
            folder: "作業",
            steps: [],
          },
        ],
      }}
      weekStart="2026-11-16"
      today="2026-11-18"
      now={600}
      onCreate={vi.fn()}
      onOpen={vi.fn()}
      onMove={vi.fn()}
      onResize={vi.fn()}
      preview={null}
      onOpenAssignment={onOpenAssignment}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "截止：期中報告 23:59" }));
  expect(onOpenAssignment).toHaveBeenCalledWith("a1");
});

test("a 行程 planned for a done 步驟 shows a check", () => {
  render(
    <WeekView
      data={{
        ...data,
        assignments: [
          {
            id: "a1",
            courseId: "c1",
            title: "報告",
            due: null,
            description: "",
            status: "未完成",
            folder: "作業",
            steps: [{ id: "s1", title: "找資料", minutes: 60, done: true }],
          },
        ],
        events: [
          {
            id: "e1",
            title: "報告：找資料",
            categoryId: null,
            notes: "",
            date: "2026-11-18",
            start: "14:00",
            end: "15:00",
            repeat: null,
            courseId: "c1",
            assignmentId: "a1",
            stepId: "s1",
          },
        ],
      }}
      weekStart="2026-11-16"
      today="2026-11-18"
      now={600}
      onCreate={vi.fn()}
      onOpen={vi.fn()}
      onMove={vi.fn()}
      onResize={vi.fn()}
      preview={null}
    />,
  );
  expect(screen.getByText(/✓ 報告：找資料/)).toBeInTheDocument();
});

test("the grid handle maps a pointer to a day and a snapped slot", () => {
  const handle = createRef<GridHandle>();
  render(
    <WeekView
      data={data}
      weekStart="2026-11-16"
      today="2026-11-18"
      now={600}
      onCreate={vi.fn()}
      onOpen={vi.fn()}
      onMove={vi.fn()}
      onResize={vi.fn()}
      preview={null}
      handle={handle}
    />,
  );
  const grid = screen.getByTestId("day-2026-11-16").parentElement!;
  vi.spyOn(grid, "getBoundingClientRect").mockReturnValue({
    left: 100,
    right: 800,
    top: 50,
    bottom: 1130,
    width: 700,
    height: 1080,
  } as DOMRect);
  // Third column (Wednesday), 75 minutes below 08:00 → the 09:00 slot.
  expect(handle.current!.slotAt(100 + 250, 50 + 1.2 * 75)).toEqual({
    date: "2026-11-18",
    start: "09:00",
  });
  expect(handle.current!.slotAt(50, 60)).toBeNull();
});
