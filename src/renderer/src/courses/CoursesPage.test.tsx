import { act, render, screen } from "@testing-library/react";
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

test("a TronClass course has 下載教材 (and no 下載作業); a 下載 that works shows no message", async () => {
  const state = testState({ courses: [{ ...course, tronclassId: 5 }] });
  const download = vi.fn().mockResolvedValue({
    ok: true,
    value: { files: [{ course: "微積分", name: "ch1.pdf" }], errors: [] },
  });
  window.api = fakeApi(state, { downloadTronClass: download });
  const onMessage = vi.fn();
  render(
    <CoursesPage
      state={state}
      header={() => null}
      toast={null}
      onMessage={onMessage}
      courseId="c1"
      assignmentId={null}
      onSelect={vi.fn()}
      onAskAi={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "下載教材" }));
  expect(download).toHaveBeenCalledWith({ courseId: "c1" });
  expect(onMessage).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "下載作業" })).toBeNull();
});

test("作業 show under 未繳交, 已過期 and 已繳交", () => {
  const a = (id: string, due: string, status: "未完成" | "已繳交") => ({
    id,
    courseId: "c1",
    title: id,
    due,
    description: "",
    status,
    folder: id,
  });
  window.api = fakeApi(testState());
  render(
    <CoursesPage
      state={testState({
        courses: [course],
        assignments: [
          a("將來", "2999-01-01T23:59", "未完成"),
          a("錯過", "2000-01-01T23:59", "未完成"),
          a("交了", "2000-01-02T23:59", "已繳交"),
        ],
      })}
      header={() => null}
      toast={null}
      onMessage={vi.fn()}
      courseId="c1"
      assignmentId={null}
      onSelect={vi.fn()}
      onAskAi={vi.fn()}
    />,
  );
  expect(screen.getByText("未繳交（1）")).toBeInTheDocument();
  expect(screen.getByText("已過期（1）")).toBeInTheDocument();
  expect(screen.getByText("已繳交（1）")).toBeInTheDocument();
});

test("a running 下載教材 shows how far it is", async () => {
  const state = testState({ courses: [{ ...course, tronclassId: 5 }] });
  let report: (p: {
    key: string;
    done: number;
    total: number;
  }) => void = () => {};
  let finish: () => void = () => {};
  window.api = fakeApi(state, {
    onDownloadProgress: (cb) => {
      report = cb;
      return () => {};
    },
    downloadTronClass: () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true, value: { files: [], errors: [] } });
      }),
  });
  render(
    <CoursesPage
      state={state}
      header={() => null}
      toast={null}
      onMessage={vi.fn()}
      courseId="c1"
      assignmentId={null}
      onSelect={vi.fn()}
      onAskAi={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "下載教材" }));
  expect(screen.getByRole("button", { name: "讀取中…" })).toBeDisabled();
  act(() => report({ key: "c1", done: 2, total: 5 }));
  expect(screen.getByRole("button", { name: "下載中 2/5" })).toBeDisabled();
  act(() => finish());
  expect(await screen.findByRole("button", { name: "下載教材" })).toBeEnabled();
});
