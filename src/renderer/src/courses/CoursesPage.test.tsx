import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Course } from "../../../shared/types";
import { fakeApi } from "../test-api";
import { testState } from "../test-state";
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
      onAskAi={vi.fn()}
    />,
  );
  return { api, onSelect, onMessage };
}

test("with no courses, the page points to TronClass", () => {
  setup([], null);
  expect(screen.getByText("還沒有課程")).toBeInTheDocument();
  expect(
    screen.getByText("到設定連接 TronClass，課程和作業會自動抓進來。"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("a selected course shows its name, 教材 and 作業, with nothing to edit", async () => {
  const a = {
    id: "a1",
    courseId: "c1",
    title: "期中報告",
    due: "2026-11-28T23:59",
    description: "",
    status: "未完成" as const,
    folder: "作業\期中報告",
  };
  const state = testState({ courses: [course], assignments: [a] });
  window.api = fakeApi(state);
  const onSelect = vi.fn();
  render(
    <CoursesPage
      state={state}
      header={() => null}
      toast={null}
      onMessage={vi.fn()}
      courseId="c1"
      assignmentId={null}
      onSelect={onSelect}
      onAskAi={vi.fn()}
    />,
  );
  expect(screen.getByRole("heading", { name: "微積分" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "教材" })).toBeInTheDocument();
  expect(
    await screen.findByText("把檔案拖到這裡，或按「加入檔案」"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: /刪除/ })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /期中報告/ }));
  expect(onSelect).toHaveBeenCalledWith("c1", "a1");
});
