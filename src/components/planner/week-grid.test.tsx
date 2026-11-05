import { render, screen, within } from "@testing-library/react";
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

  describe("imported events", () => {
    const base = { color: null, kind: "imported" } as const;

    it("shows an all-day event in the header strip, not the time grid", () => {
      render(
        <WeekGrid
          week={{
            ...week,
            events: [
              {
                ...base,
                id: "d1",
                title: "校慶",
                allDay: true,
                start: localToUtcMs("2026-11-18", "00:00", tz),
                end: localToUtcMs("2026-11-20", "00:00", tz),
              },
            ],
          }}
          tz={tz}
        />,
      );
      const strips = screen.getAllByTestId("all-day-strip");
      expect(strips).toHaveLength(7);
      expect(within(strips[2]!).getByText("校慶")).toBeInTheDocument();
      expect(within(strips[3]!).getByText("校慶")).toBeInTheDocument();
      expect(within(strips[4]!).queryByText("校慶")).toBeNull();
      for (const col of screen.getAllByTestId("day-column")) {
        expect(within(col).queryByText("校慶")).toBeNull();
      }
    });

    it("labels a timed imported event and lays overlapping events side by side", () => {
      render(
        <WeekGrid
          week={{
            ...week,
            events: [
              {
                ...base,
                id: "t1",
                title: "社團迎新",
                allDay: false,
                start: localToUtcMs("2026-11-16", "10:00", tz),
                end: localToUtcMs("2026-11-16", "11:00", tz),
              },
              week.events[0]!,
            ],
          }}
          tz={tz}
        />,
      );
      const imp = screen.getByLabelText("社團迎新（匯入）");
      expect(imp.style.width).toBe("50%");
      expect(imp.style.left).toBe("0%");
      const cls = screen.getByText("統計學").closest<HTMLElement>("[style]");
      expect(cls?.style.width).toBe("50%");
      expect(cls?.style.left).toBe("50%");
    });

    it("clamps an event starting before the grid to the top and shows its real time range", () => {
      render(
        <WeekGrid
          week={{
            ...week,
            events: [
              {
                ...base,
                id: "e1",
                title: "早課",
                allDay: false,
                start: localToUtcMs("2026-11-16", "06:00", tz),
                end: localToUtcMs("2026-11-16", "08:00", tz),
              },
            ],
          }}
          tz={tz}
        />,
      );
      const el = screen.getByLabelText("早課（匯入）");
      expect(el.style.top).toBe("0px");
      expect(el).toHaveTextContent("06:00–08:00");
    });
  });
});
