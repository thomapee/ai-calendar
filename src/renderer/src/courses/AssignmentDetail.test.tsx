import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Assignment } from "../../../shared/types";
import { fakeApi } from "../test-api";
import { testState } from "../test-state";
import { AssignmentDetail } from "./AssignmentDetail";

const assignment: Assignment = {
  id: "a1",
  courseId: "c1",
  title: "期中報告",
  due: null,
  description: "",
  status: "未完成",
  folder: "作業\\期中報告",
  steps: [{ id: "s1", title: "找資料", minutes: 60, done: false }],
};

function setup(a: Assignment = assignment) {
  const state = testState({
    courses: [{ id: "c1", name: "微積分", color: "#4f7cff", folder: "微積分" }],
    assignments: [a],
  });
  const api = fakeApi(state);
  window.api = api;
  const onBack = vi.fn();
  render(
    <AssignmentDetail
      data={state.data}
      assignmentId="a1"
      onBack={onBack}
      onMessage={vi.fn()}
      historyVersion={0}
      onAskAi={vi.fn()}
    />,
  );
  return { api, onBack };
}

test("a 截止 with a date only is sent as 23:59", async () => {
  const { api } = setup();
  const update = vi.spyOn(api, "updateAssignment");
  await userEvent.type(screen.getByLabelText("截止日期"), "2026-11-28");
  await userEvent.tab();
  expect(update).toHaveBeenCalledWith("a1", { due: "2026-11-28T23:59" });
});

test("clearing the 截止 date sends no 截止", async () => {
  const { api } = setup({ ...assignment, due: "2026-11-28T18:00" });
  const update = vi.spyOn(api, "updateAssignment");
  expect(screen.getByLabelText<HTMLInputElement>("截止時間").value).toBe(
    "18:00",
  );
  await userEvent.clear(screen.getByLabelText("截止日期"));
  await userEvent.tab();
  expect(update).toHaveBeenCalledWith("a1", { due: null });
});

test("ticking a step marks it done, and new steps can be added", async () => {
  const { api } = setup();
  const updateStep = vi.spyOn(api, "updateStep");
  const addStep = vi.spyOn(api, "addStep");
  await userEvent.click(screen.getByRole("checkbox", { name: "找資料" }));
  expect(updateStep).toHaveBeenCalledWith("s1", { done: true });
  await userEvent.type(screen.getByLabelText("新步驟"), "寫初稿");
  await userEvent.type(screen.getByLabelText("新步驟預估分鐘"), "120");
  await userEvent.click(screen.getByRole("button", { name: "新增步驟" }));
  expect(addStep).toHaveBeenCalledWith("a1", { title: "寫初稿", minutes: 120 });
});

test("已繳交 marks the 作業 handed in", async () => {
  const { api } = setup();
  const update = vi.spyOn(api, "updateAssignment");
  await userEvent.click(screen.getByRole("checkbox", { name: "已繳交" }));
  expect(update).toHaveBeenCalledWith("a1", { status: "已繳交" });
});

test("the 作業 shows its 附件 and 產出 folders", async () => {
  setup();
  expect(screen.getByRole("heading", { name: "附件" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "產出" })).toBeInTheDocument();
  expect(
    await screen.findAllByText("把檔案拖到這裡，或按「加入檔案」"),
  ).toHaveLength(2);
});
