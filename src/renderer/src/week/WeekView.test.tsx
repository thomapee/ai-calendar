import { fireEvent, render, screen } from "@testing-library/react";
import type { Data } from "../../../shared/types";
import { WeekView } from "./WeekView";

const data: Data = {
  version: 1,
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
