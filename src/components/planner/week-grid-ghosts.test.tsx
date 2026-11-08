import { render, screen, within } from "@testing-library/react";
import { localToUtcMs } from "@/lib/time";
import type { WeekData } from "@/lib/week-types";
import { localMinutesToY } from "./grid-geometry";
import type { PreviewGhost } from "./preview-ghosts";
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
const at = (date: string, time: string) => localToUtcMs(date, time, tz);

const week: WeekData = {
  weekStart: "2026-11-16",
  days,
  windows: [],
  semesterSet: true,
  semesterWeek: 10,
  events: [
    {
      id: "b1",
      kind: "block",
      title: "讀書",
      start: at("2026-11-17", "19:00"),
      end: at("2026-11-17", "20:00"),
      color: null,
      blockStatus: "planned",
      itemId: "i1",
    },
  ],
};

const add: PreviewGhost = {
  index: 0,
  op: "add",
  title: "寫報告",
  to: { start: at("2026-11-18", "09:00"), end: at("2026-11-18", "10:00") },
  reasons: [],
};
const move: PreviewGhost = {
  index: 1,
  op: "move",
  title: "讀書",
  blockId: "b1",
  from: { start: at("2026-11-17", "19:00"), end: at("2026-11-17", "20:00") },
  to: { start: at("2026-11-19", "14:00"), end: at("2026-11-19", "15:00") },
  reasons: [],
};
const remove: PreviewGhost = {
  index: 2,
  op: "remove",
  title: "讀書",
  blockId: "b1",
  from: { start: at("2026-11-17", "19:00"), end: at("2026-11-17", "20:00") },
  reasons: [],
};

const column = (i: number) =>
  screen.getAllByTestId("day-column")[i] as HTMLElement;

describe("WeekGrid preview ghosts", () => {
  it("draws an add as a ghost at the new time", () => {
    render(<WeekGrid week={week} tz={tz} ghosts={[add]} />);
    const ghost = within(column(2)).getByTestId("preview-ghost");
    expect(ghost).toHaveTextContent("寫報告");
    expect(ghost.style.top).toBe(`${localMinutesToY(540)}px`);
    expect(ghost).toHaveClass("border-sky-500");
  });

  it("draws a move as a dashed outline at the old time plus a ghost at the new one", () => {
    render(<WeekGrid week={week} tz={tz} ghosts={[move]} />);
    const outline = within(column(1)).getByTestId("preview-ghost-from");
    expect(outline).toHaveClass("border-dashed");
    expect(outline.style.top).toBe(`${localMinutesToY(1140)}px`);
    const ghost = within(column(3)).getByTestId("preview-ghost");
    expect(ghost).toHaveTextContent("讀書");
    expect(ghost.style.top).toBe(`${localMinutesToY(840)}px`);
  });

  it("strikes through the existing block of a remove", () => {
    render(<WeekGrid week={week} tz={tz} ghosts={[remove]} />);
    const block = screen.getByText("讀書").closest("[data-preview-removed]");
    expect(block).not.toBeNull();
    expect(block).toHaveClass("line-through");
    expect(screen.queryByTestId("preview-ghost")).toBeNull();
  });

  it("draws a conflicting ghost in red and puts the first reason in its title", () => {
    render(
      <WeekGrid
        week={week}
        tz={tz}
        ghosts={[
          {
            ...add,
            reasons: ["和「統計學」撞時間", "超過截止時間"],
          },
        ]}
      />,
    );
    const ghost = screen.getByTestId("preview-ghost");
    expect(ghost).toHaveClass("border-red-500");
    expect(ghost).not.toHaveClass("border-sky-500");
    expect(ghost).toHaveAttribute("title", "和「統計學」撞時間");
    expect(ghost).toHaveTextContent("和「統計學」撞時間");
  });

  it("shows the ghosts of whichever week is on screen", () => {
    const nextWeek: WeekData = {
      ...week,
      weekStart: "2026-11-23",
      days: days.map((d) => `2026-11-${Number(d.slice(8)) + 7}`),
      events: [],
    };
    const later: PreviewGhost = {
      ...add,
      to: { start: at("2026-11-24", "09:00"), end: at("2026-11-24", "10:00") },
    };
    const { rerender } = render(
      <WeekGrid week={week} tz={tz} ghosts={[add, later]} />,
    );
    expect(screen.getAllByTestId("preview-ghost")).toHaveLength(1);
    expect(within(column(2)).getByTestId("preview-ghost")).toBeInTheDocument();

    rerender(<WeekGrid week={nextWeek} tz={tz} ghosts={[add, later]} />);
    expect(screen.getAllByTestId("preview-ghost")).toHaveLength(1);
    expect(within(column(1)).getByTestId("preview-ghost")).toBeInTheDocument();
  });

  it("draws nothing without ghosts", () => {
    render(<WeekGrid week={week} tz={tz} />);
    expect(screen.queryByTestId("preview-ghost")).toBeNull();
  });
});
