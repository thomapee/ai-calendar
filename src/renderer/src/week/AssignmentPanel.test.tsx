import { fireEvent, render, screen } from "@testing-library/react";
import type { Assignment } from "../../../shared/types";
import { testState } from "../test-state";
import { AssignmentPanel } from "./AssignmentPanel";

const a = (over: Partial<Assignment>): Assignment => ({
  id: "a",
  courseId: "c1",
  title: "報告",
  due: null,
  description: "",
  status: "未完成",
  folder: "作業\\報告",
  steps: [],
  ...over,
});

function setup() {
  const { data } = testState({
    courses: [{ id: "c1", name: "微積分", color: "#4f7cff", folder: "微積分" }],
    assignments: [
      a({ id: "none", title: "沒截止" }),
      a({
        id: "soon",
        title: "期中報告",
        due: "2026-11-28T23:59",
        steps: [
          { id: "s1", title: "找資料", minutes: 60, done: false },
          { id: "s2", title: "已做完", minutes: 30, done: true },
        ],
      }),
      a({ id: "done", title: "交了", status: "已繳交" }),
    ],
  });
  const onOpen = vi.fn();
  const onDragStep = vi.fn();
  render(
    <AssignmentPanel data={data} onOpen={onOpen} onDragStep={onDragStep} />,
  );
  return { onOpen, onDragStep };
}

test("lists unfinished 作業 by 截止 with their unfinished steps", () => {
  setup();
  const titles = screen
    .getAllByRole("button", { name: /^開啟作業/ })
    .map((b) => b.textContent);
  expect(titles[0]).toContain("期中報告");
  expect(titles[1]).toContain("沒截止");
  expect(screen.queryByText("交了")).not.toBeInTheDocument();
  expect(screen.getByText("找資料")).toBeInTheDocument();
  expect(screen.queryByText("已做完")).not.toBeInTheDocument();
});

test("pressing on a step starts dragging it; clicking a 作業 opens it", () => {
  const { onOpen, onDragStep } = setup();
  fireEvent.pointerDown(screen.getByText("找資料"), {
    button: 0,
    clientX: 5,
    clientY: 6,
  });
  expect(onDragStep).toHaveBeenCalledWith(
    expect.objectContaining({ id: "s1" }),
    expect.objectContaining({ id: "soon" }),
    { x: 5, y: 6 },
  );
  fireEvent.click(screen.getByRole("button", { name: /開啟作業 期中報告/ }));
  expect(onOpen).toHaveBeenCalledWith("soon");
});

test("the panel collapses and opens again", () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "收起作業欄" }));
  expect(screen.queryByText("找資料")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "打開作業欄" }));
  expect(screen.getByText("找資料")).toBeInTheDocument();
});
