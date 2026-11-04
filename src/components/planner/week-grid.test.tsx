import { render, screen } from "@testing-library/react";
import { localToUtcMs } from "@/lib/time";
import type { WeekData } from "@/lib/week-types";
import { localMinutesToY } from "./grid-geometry";
import { WeekGrid } from "./week-grid";

const tz = "Asia/Taipei";
const days = [
  "2026-11-16",
  "2026-11-17",
  "2026-11-18",
  "2026-11-19",
  "2026-11-20",
  "2026-11-21",
  "2026-11-22",
];

const week: WeekData = {
  weekStart: "2026-11-16",
  days,
  windows: [],
  semesterSet: true,
  semesterWeek: 10,
  events: [
    {
      id: "c1:2026-11-16",
      kind: "class",
      title: "統計學",
      start: localToUtcMs("2026-11-16", "10:20", tz),
      end: localToUtcMs("2026-11-16", "12:10", tz),
      color: "#3b82f6",
    },
    {
      id: "b1",
      kind: "block",
      title: "讀書",
      start: localToUtcMs("2026-11-17", "19:00", tz),
      end: localToUtcMs("2026-11-17", "20:00", tz),
      color: null,
      blockStatus: "done",
    },
  ],
};

describe("WeekGrid", () => {
  it("renders seven day headers", () => {
    render(<WeekGrid week={week} tz={tz} />);
    expect(screen.getByText("一 16")).toBeInTheDocument();
    expect(screen.getByText("日 22")).toBeInTheDocument();
    expect(screen.getAllByTestId("day-column")).toHaveLength(7);
  });

  it("positions a class by its local start time", () => {
    render(<WeekGrid week={week} tz={tz} />);
    const el = screen.getByText("統計學").closest<HTMLElement>("[style]");
    expect(el?.style.top).toBe(`${localMinutesToY(620)}px`);
  });

  it("marks done blocks with a check", () => {
    render(<WeekGrid week={week} tz={tz} />);
    expect(screen.getByText("✓ 讀書")).toBeInTheDocument();
  });

  it("shows the semester banner only when the semester is not set", () => {
    const { rerender } = render(<WeekGrid week={week} tz={tz} />);
    expect(screen.queryByRole("link", { name: /先到設定/ })).toBeNull();
    rerender(<WeekGrid week={{ ...week, semesterSet: false }} tz={tz} />);
    expect(screen.getByRole("link", { name: /先到設定/ })).toHaveAttribute(
      "href",
      "/settings",
    );
  });
});
