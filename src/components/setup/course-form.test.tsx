import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  addSessionAction,
  deleteCourseAction,
  removeClassSkipAction,
} from "@/app/actions/setup";
import type { Course, SessionWithSkips } from "@/server/planner/courses";
import { CourseForm } from "./course-form";

vi.mock("@/app/actions/setup");

const course: Course & { sessions: SessionWithSkips[] } = {
  id: "c1",
  name: "微積分",
  code: null,
  color: "#3b82f6",
  sessions: [],
};

describe("CourseForm", () => {
  it("shows the action error next to the session form", async () => {
    vi.mocked(addSessionAction).mockResolvedValue({
      ok: false,
      error: "結束時間必須晚於開始時間",
    });
    render(<CourseForm courses={[course]} />);
    await userEvent.click(screen.getByRole("button", { name: "新增上課時間" }));
    expect(
      await screen.findByText("結束時間必須晚於開始時間"),
    ).toBeInTheDocument();
    expect(addSessionAction).toHaveBeenCalledWith(
      expect.objectContaining({ courseId: "c1", weekday: 1 }),
    );
  });

  it("asks before deleting a course and can cancel", async () => {
    vi.mocked(deleteCourseAction).mockReset();
    vi.mocked(deleteCourseAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    render(<CourseForm courses={[course]} />);
    await userEvent.click(screen.getByRole("button", { name: "刪除課程" }));
    expect(
      screen.getByText("確定刪除「微積分」及其上課時間？"),
    ).toBeInTheDocument();
    expect(deleteCourseAction).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(
      screen.queryByText("確定刪除「微積分」及其上課時間？"),
    ).not.toBeInTheDocument();
    expect(deleteCourseAction).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "刪除課程" }));
    await userEvent.click(screen.getByRole("button", { name: "刪除" }));
    expect(deleteCourseAction).toHaveBeenCalledWith("c1");
  });
});

describe("CourseForm class skips", () => {
  const withSkips = {
    ...course,
    sessions: [
      {
        id: "s1",
        courseId: "c1",
        weekday: 5,
        startTime: "10:20",
        endTime: "12:10",
        location: null,
        skips: ["2026-11-20", "2026-12-04"],
      },
    ],
  };

  it("lists each skip with its weekday and restores it", async () => {
    vi.mocked(removeClassSkipAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    render(<CourseForm courses={[withSkips]} />);
    expect(screen.getByText("11/20（五）停課")).toBeInTheDocument();
    expect(screen.getByText("12/4（五）停課")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "恢復" })[0]!);
    expect(removeClassSkipAction).toHaveBeenCalledWith({
      sessionId: "s1",
      date: "2026-11-20",
    });
  });
});
