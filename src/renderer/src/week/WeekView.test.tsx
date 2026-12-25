import { fireEvent, render, screen } from "@testing-library/react";
import type { Data } from "../../../shared/types";
import { WeekView } from "./WeekView";

const data: Data = {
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

test("an unfinished 作業 due this week shows under its date and opens from the list", () => {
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
  fireEvent.click(screen.getByRole("button", { name: "1 項截止" }));
  fireEvent.click(screen.getByRole("button", { name: /期中報告/ }));
  expect(onOpenAssignment).toHaveBeenCalledWith("a1");
});

test("a 讀書時段 of a 作業 already handed in shows a check", () => {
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
            status: "已繳交",
            folder: "作業",
          },
        ],
        events: [
          {
            id: "e1",
            title: "報告",
            notes: "",
            date: "2026-11-18",
            start: "14:00",
            end: "15:00",
            repeat: null,
            courseId: "c1",
            assignmentId: "a1",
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
  expect(screen.getByText(/✓ 報告/)).toBeInTheDocument();
});

test("a click on a 行程's bottom edge opens it and leaves an end that is off the grid; a drag changes it", () => {
  const onOpen = vi.fn();
  const onResize = vi.fn();
  render(
    <WeekView
      data={{
        ...data,
        events: [
          {
            id: "e1",
            title: "微積分",
            notes: "",
            date: "2026-11-18",
            start: "09:05",
            end: "09:55",
            repeat: null,
            courseId: null,
            assignmentId: null,
          },
        ],
      }}
      weekStart="2026-11-16"
      today="2026-11-18"
      now={600}
      onCreate={vi.fn()}
      onOpen={onOpen}
      onMove={vi.fn()}
      onResize={onResize}
      preview={null}
    />,
  );
  const edge = screen
    .getByTestId("day-2026-11-18")
    .querySelector(".cursor-ns-resize")!;
  fireEvent.pointerDown(edge, { button: 0, clientY: 100 });
  fireEvent.pointerUp(window, { clientY: 100 });
  expect(onResize).not.toHaveBeenCalled();
  expect(onOpen).toHaveBeenCalledTimes(1);

  fireEvent.pointerDown(edge, { button: 0, clientY: 100 });
  fireEvent.pointerMove(window, { clientY: 160 });
  fireEvent.pointerUp(window, { clientY: 160 });
  expect(onResize).toHaveBeenCalledTimes(1);
  expect(onOpen).toHaveBeenCalledTimes(1);

  // Scrolled by 60 px during the drag, the pointer is as much further down the week.
  const by120 = onResize.mock.calls[0]![1] as string;
  const box = vi.spyOn(Element.prototype, "getBoundingClientRect");
  box.mockReturnValue({ top: 0, width: 700 } as DOMRect);
  fireEvent.pointerDown(edge, { button: 0, clientY: 100 });
  box.mockReturnValue({ top: -60, width: 700 } as DOMRect);
  fireEvent.pointerMove(window, { clientY: 100 });
  fireEvent.pointerUp(window, { clientY: 100 });
  box.mockRestore();
  expect(onResize.mock.calls[1]![1]).toBe(by120);
});
