import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { weekStart } from "../../../shared/calendar";
import type { Course } from "../../../shared/types";
import { fakeApi } from "../test-api";
import { testState } from "../test-state";
import { localToday } from "../../../shared/calendar";
import { CoursesPage } from "./CoursesPage";

const course: Course = {
  id: "c1",
  name: "微積分",
  color: "#4f7cff",
  folder: "微積分",
};

function setup(courses: Course[], courseId: string | null) {
  const state = testState({ courses });
  const api = fakeApi(state);
  window.api = api;
  const onSelect = vi.fn();
  const onMessage = vi.fn();
  render(
    <CoursesPage
      state={state}
      header={() => null}
      toast={null}
      onMessage={onMessage}
      courseId={courseId}
      assignmentId={null}
      onSelect={onSelect}
      historyVersion={0}
      onAskAi={vi.fn()}
    />,
  );
  return { api, onSelect, onMessage };
}

test("with no courses, the page invites adding the first one", async () => {
  const { api } = setup([], null);
  const add = vi.spyOn(api, "addCourse");
  expect(screen.getByText("還沒有課程")).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText("新課程名稱"), "微積分");
  await userEvent.click(screen.getByRole("button", { name: "新增課程" }));
  expect(add).toHaveBeenCalledWith({ name: "微積分" });
});

test("a selected course shows its class times, 教材 and 作業", async () => {
  setup([course], "c1");
  expect(screen.getByLabelText<HTMLInputElement>("課程名稱").value).toBe(
    "微積分",
  );
  expect(screen.queryByLabelText("課程顏色")).toBeNull();
  expect(screen.getByRole("heading", { name: "上課時間" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "教材" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "作業" })).toBeInTheDocument();
  expect(
    await screen.findByText("把檔案拖到這裡，或按「加入檔案」"),
  ).toBeInTheDocument();
});

test("adding a class time sends that weekday's date in the current week", async () => {
  const { api } = setup([course], "c1");
  const add = vi.spyOn(api, "addClassTime");
  const form = screen.getByRole("form", { name: "新增上課時間" });
  await userEvent.selectOptions(within(form).getByLabelText("星期"), "1");
  const start = within(form).getByLabelText("開始");
  const end = within(form).getByLabelText("結束");
  await userEvent.clear(start);
  await userEvent.type(start, "10:10");
  await userEvent.clear(end);
  await userEvent.type(end, "12:00");
  await userEvent.click(within(form).getByRole("button", { name: "新增" }));
  expect(add).toHaveBeenCalledWith("c1", {
    date: weekStart(localToday(), 1),
    start: "10:10",
    end: "12:00",
  });
});

test("deleting a course asks once, then says where its folder is", async () => {
  const { api, onMessage } = setup([course], "c1");
  const del = vi.spyOn(api, "deleteCourse");
  await userEvent.click(screen.getByRole("button", { name: "刪除課程" }));
  expect(del).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "確定刪除" }));
  expect(del).toHaveBeenCalledWith("c1");
  expect(onMessage).toHaveBeenCalledWith(
    "已刪除，資料夾仍在 文件\\AI日曆\\微積分",
  );
});

test("saving a field of a 作業 keeps the focus where the student moved it", () => {
  const a = {
    id: "a1",
    courseId: "c1",
    title: "期中報告",
    due: null,
    description: "",
    status: "未完成" as const,
    folder: "作業\期中報告",
    steps: [],
  };
  const state = testState({ courses: [course], assignments: [a] });
  window.api = fakeApi(state);
  const props = {
    header: () => null,
    toast: null,
    onMessage: vi.fn(),
    courseId: "c1",
    assignmentId: "a1",
    onSelect: vi.fn(),
    historyVersion: 0,
    onAskAi: vi.fn(),
  };
  const { rerender } = render(<CoursesPage state={state} {...props} />);
  const time = screen.getByLabelText("截止時間");
  time.focus();
  // The date the student just left was saved; the new state arrives.
  const saved = testState({
    courses: [course],
    assignments: [{ ...a, due: "2026-11-28T23:59" }],
  });
  rerender(<CoursesPage state={saved} {...props} />);
  expect(document.activeElement).toBe(screen.getByLabelText("截止時間"));
});
