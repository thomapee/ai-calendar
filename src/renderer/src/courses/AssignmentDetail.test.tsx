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
      onAskAi={vi.fn()}
    />,
  );
  return { api, onBack };
}

test("the 作業 shows its title, 截止 and 說明 as text, with nothing to edit", () => {
  setup({ ...assignment, due: "2026-11-28T18:00", description: "寫三頁" });
  expect(screen.getByRole("heading", { name: "期中報告" })).toBeInTheDocument();
  expect(screen.getByText("截止 11/28 18:00")).toBeInTheDocument();
  expect(screen.getByText("寫三頁")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: /刪除/ })).toBeNull();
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
