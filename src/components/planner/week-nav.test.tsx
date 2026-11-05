import { render, screen } from "@testing-library/react";
import { WeekNav } from "./week-nav";

describe("WeekNav", () => {
  it("shows the semester week and date range", () => {
    render(<WeekNav weekStart="2026-11-16" semesterWeek={10} />);
    expect(screen.getByText("第 10 週 · 11/16 – 11/22")).toBeInTheDocument();
  });

  it("omits the week number when it is null", () => {
    render(<WeekNav weekStart="2026-11-16" semesterWeek={null} />);
    expect(screen.getByText("11/16 – 11/22")).toBeInTheDocument();
  });

  it("links to the previous, current and next week", () => {
    render(<WeekNav weekStart="2026-11-16" semesterWeek={10} />);
    expect(screen.getByRole("link", { name: "上一週" })).toHaveAttribute(
      "href",
      "/?week=2026-11-09",
    );
    expect(screen.getByRole("link", { name: "本週" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(screen.getByRole("link", { name: "下一週" })).toHaveAttribute(
      "href",
      "/?week=2026-11-23",
    );
  });

  it("offers the calendar export as a download", () => {
    render(<WeekNav weekStart="2026-11-16" semesterWeek={10} />);
    const link = screen.getByRole("link", { name: "匯出 .ics" });
    expect(link).toHaveAttribute("href", "/api/export");
    expect(link).toHaveAttribute("download");
  });
});
