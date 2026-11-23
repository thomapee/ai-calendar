import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Api } from "../../../shared/api";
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

function setup(a: Assignment = assignment, overrides: Partial<Api> = {}) {
  const state = testState({
    courses: [{ id: "c1", name: "微積分", color: "#4f7cff", folder: "微積分" }],
    assignments: [a],
  });
  const api = fakeApi(state, overrides);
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

const failed = () =>
  Promise.resolve({ ok: false as const, error: "找不到作業" });

test("a failed save puts the field back to the saved value", async () => {
  setup(assignment, { updateAssignment: failed });
  const title = screen.getByLabelText<HTMLInputElement>("作業標題");
  await userEvent.type(title, "改了");
  await userEvent.tab();
  await vi.waitFor(() => expect(title.value).toBe("期中報告"));
  const note = screen.getByLabelText<HTMLTextAreaElement>("說明");
  await userEvent.type(note, "寫了");
  await userEvent.tab();
  await vi.waitFor(() => expect(note.value).toBe(""));
  const date = screen.getByLabelText<HTMLInputElement>("截止日期");
  await userEvent.type(date, "2026-11-28");
  await userEvent.tab();
  await vi.waitFor(() => expect(date.value).toBe(""));
});

test("a failed step save puts the 步驟 field back", async () => {
  setup(assignment, { updateStep: failed });
  const name = screen.getByLabelText<HTMLInputElement>("步驟名稱");
  await userEvent.type(name, "再找");
  await userEvent.tab();
  await vi.waitFor(() => expect(name.value).toBe("找資料"));
  const minutes = screen.getByLabelText<HTMLInputElement>("預估分鐘");
  await userEvent.clear(minutes);
  await userEvent.type(minutes, "5");
  await userEvent.tab();
  await vi.waitFor(() => expect(minutes.value).toBe("60"));
});

test("a refused rename resets only the title, not a 說明 being typed", async () => {
  let refuse: () => void = () => undefined;
  const refused = new Promise<void>((resolve) => (refuse = resolve));
  setup(assignment, {
    updateAssignment: (_id, patch) =>
      patch.title === undefined
        ? Promise.resolve({ ok: true as const, value: undefined })
        : refused.then(() => ({ ok: false as const, error: "已有同名" })),
  });
  const title = screen.getByLabelText<HTMLInputElement>("作業標題");
  await userEvent.type(title, "改了");
  await userEvent.tab();
  const note = screen.getByLabelText<HTMLTextAreaElement>("說明");
  await userEvent.type(note, "寫到一半");
  refuse();
  await vi.waitFor(() => expect(title.value).toBe("期中報告"));
  expect(note.value).toBe("寫到一半");
});
