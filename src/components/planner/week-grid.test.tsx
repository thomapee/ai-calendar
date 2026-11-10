import { fireEvent, render, screen, within } from "@testing-library/react";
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

    it("draws an event on every day it covers, clipped to the day", () => {
      const { unmount } = render(
        <WeekGrid
          week={{
            ...week,
            events: [
              {
                ...base,
                id: "prev",
                title: "夜間活動",
                allDay: false,
                start: localToUtcMs("2026-11-15", "22:00", tz),
                end: localToUtcMs("2026-11-16", "01:00", tz),
              },
            ],
          }}
          tz={tz}
        />,
      );
      const cols = screen.getAllByTestId("day-column");
      const mon = within(cols[0]!).getByLabelText("夜間活動（匯入）");
      expect(mon.style.top).toBe("0px");
      expect(mon).toHaveTextContent("22:00–01:00");
      expect(within(cols[6]!).queryByLabelText("夜間活動（匯入）")).toBeNull();
      unmount();

      render(
        <WeekGrid
          week={{
            ...week,
            events: [
              {
                ...base,
                id: "cross",
                title: "跨夜",
                allDay: false,
                start: localToUtcMs("2026-11-18", "23:00", tz),
                end: localToUtcMs("2026-11-19", "01:00", tz),
              },
            ],
          }}
          tz={tz}
        />,
      );
      const days2 = screen.getAllByTestId("day-column");
      const wed = within(days2[2]!).getByLabelText("跨夜（匯入）");
      expect(wed.style.top).toBe(`${localMinutesToY(23 * 60)}px`);
      expect(wed.style.height).toBe(
        `${localMinutesToY(24 * 60) - localMinutesToY(23 * 60)}px`,
      );
      expect(
        within(days2[3]!).getByLabelText("跨夜（匯入）"),
      ).toHaveTextContent("23:00–01:00");
    });

    it("keeps imported events read-only: not draggable, no menu", () => {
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
              {
                ...base,
                id: "d1",
                title: "校慶",
                allDay: true,
                start: localToUtcMs("2026-11-18", "00:00", tz),
                end: localToUtcMs("2026-11-19", "00:00", tz),
              },
            ],
          }}
          tz={tz}
          onBlockDragStart={vi.fn()}
          onBlockAction={vi.fn()}
        />,
      );
      for (const name of ["社團迎新（匯入）", "校慶（匯入）"]) {
        const el = screen.getByLabelText(name);
        expect(el).not.toHaveAttribute("draggable");
        fireEvent.click(el);
      }
      expect(screen.queryByRole("menu")).toBeNull();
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

describe("WeekGrid focus after a menu choice", () => {
  const planned: WeekData = {
    ...week,
    events: [
      {
        id: "p1",
        kind: "block",
        title: "複習",
        start: localToUtcMs("2026-11-18", "14:00", tz),
        end: localToUtcMs("2026-11-18", "15:00", tz),
        color: null,
        blockStatus: "planned",
        itemId: "i1",
      },
    ],
  };

  function chooseDone(ui: (w: WeekData) => React.ReactElement) {
    const view = render(ui(planned));
    fireEvent.click(screen.getByRole("button", { name: /複習/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "完成" }));
    return view;
  }

  it("leaves focus alone when the action changed nothing and the student moved on", () => {
    const ui = (w: WeekData) => (
      <>
        <input aria-label="elsewhere" />
        <WeekGrid week={w} tz={tz} onBlockAction={() => {}} />
      </>
    );
    const { rerender } = chooseDone(ui);
    const elsewhere = screen.getByLabelText("elsewhere");
    elsewhere.focus();
    // A later, unrelated refresh brings a new week object.
    rerender(ui({ ...planned }));
    expect(elsewhere).toHaveFocus();
  });

  it("leaves focus alone when the student clicked somewhere blank before a refresh", () => {
    const ui = (w: WeekData) => (
      <WeekGrid week={w} tz={tz} onBlockAction={() => {}} />
    );
    const { rerender } = chooseDone(ui);
    fireEvent.pointerDown(document.body);
    (document.activeElement as HTMLElement).blur();
    rerender(ui({ ...planned }));
    expect(document.body).toHaveFocus();
  });

  it("moves focus to the grid when the chosen event disappears", () => {
    const ui = (w: WeekData) => (
      <WeekGrid week={w} tz={tz} onBlockAction={() => {}} />
    );
    const { rerender, container } = chooseDone(ui);
    rerender(ui({ ...planned, events: [] }));
    expect(container.querySelector("[tabindex='-1']")).toHaveFocus();
  });
});
