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
      }),
      a({ id: "done", title: "交了", status: "已繳交" }),
    ],
  });
  const onOpen = vi.fn();
  const onDragStudy = vi.fn();
  render(
    <AssignmentPanel data={data} onOpen={onOpen} onDragStudy={onDragStudy} />,
  );
  return { onOpen, onDragStudy };
}

test("lists unfinished 作業 by 截止, each with a 讀書時段 to drag", () => {
  setup();
  const titles = screen
    .getAllByRole("button", { name: /^開啟作業/ })
    .map((b) => b.textContent);
  expect(titles[0]).toContain("期中報告");
  expect(titles[1]).toContain("沒截止");
  expect(screen.queryByText("交了")).not.toBeInTheDocument();
  expect(screen.getAllByText("讀書時段")).toHaveLength(2);
});

test("pressing on a 讀書時段 starts dragging it; clicking a 作業 opens it", () => {
  const { onOpen, onDragStudy } = setup();
  fireEvent.pointerDown(screen.getByLabelText("拖曳 期中報告 的讀書時段"), {
    button: 0,
    clientX: 5,
    clientY: 6,
  });
  expect(onDragStudy).toHaveBeenCalledWith(
    expect.objectContaining({ id: "soon" }),
    { x: 5, y: 6 },
  );
  fireEvent.click(screen.getByRole("button", { name: /開啟作業 期中報告/ }));
  expect(onOpen).toHaveBeenCalledWith("soon");
});

test("the panel collapses and opens again", () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "收起作業欄" }));
  expect(screen.queryByText("讀書時段")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "打開作業欄" }));
  expect(screen.getAllByText("讀書時段")[0]).toBeInTheDocument();
});
