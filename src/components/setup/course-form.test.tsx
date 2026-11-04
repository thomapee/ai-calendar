import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { addSessionAction, deleteCourseAction } from "@/app/actions/setup";
import type { Course, Session } from "@/server/planner/courses";
import { CourseForm } from "./course-form";

vi.mock("@/app/actions/setup");

const course: Course & { sessions: Session[] } = {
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
