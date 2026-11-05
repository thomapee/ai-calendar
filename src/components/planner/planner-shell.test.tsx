import {
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  deleteBlockAction,
  moveBlockAction,
  placeBlockAction,
  setBlockStatusAction,
} from "@/app/actions/items";
import { refreshStaleSourcesAction } from "@/app/actions/calendar";
import { closeCheckinAction } from "@/app/actions/checkin";
import type { Checkin } from "@/server/planner/checkin";
import { localToUtcMs } from "@/lib/time";
import type { WeekData } from "@/lib/week-types";
import type { InboxItem } from "@/server/planner/items";
import { PlannerShell } from "./planner-shell";

vi.mock("@/app/actions/items");
vi.mock("@/app/actions/calendar");
vi.mock("@/app/actions/checkin");

const { refresh, router } = vi.hoisted(() => {
  const refresh = vi.fn();
  return { refresh, router: { refresh } };
});
vi.mock("next/navigation", () => ({ useRouter: () => router }));

beforeEach(() => {
  vi.mocked(refreshStaleSourcesAction).mockResolvedValue({
    ok: true,
    data: { refreshed: 0 },
  });
});

const tz = "Asia/Taipei";
const NOW = Date.parse("2026-11-16T04:00:00Z");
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
  semesterSet: true,
  semesterWeek: 10,
  windows: [],
  events: [
    {
      id: "b1",
      kind: "block",
      title: "複習",
      start: localToUtcMs("2026-11-17", "19:00", tz),
      end: localToUtcMs("2026-11-17", "20:00", tz),
      color: null,
      itemId: "i1",
      blockStatus: "planned",
    },
  ],
};

const items: InboxItem[] = [
  {
    id: "i1",
    kind: "assignment",
    title: "作業一",
    courseId: null,
    due: null,
    notes: null,
    estimateMinutes: null,
    status: "open",
    origin: "manual",
    createdAt: "2026-11-01T00:00:00.000Z",
    sourceId: null,
    eventKey: null,
    editedFields: "[]",
    sourceRemoved: false,
    courseName: null,
    courseColor: null,
    steps: [
      {
        id: "s1",
        itemId: "i1",
        title: "寫摘要",
        minutes: 30,
        status: "todo",
        position: 0,
        scheduled: false,
      },
    ],
  },
];

const dataTransfer = () => ({
  setData: vi.fn(),
  effectAllowed: "",
  dropEffect: "",
});

const checkin: Checkin = {
  today: "2026-11-16",
  tomorrow: "2026-11-17",
  autoOpen: false,
  tomorrowEvents: [],
  dueSoon: [],
  overdue: [],
};

function renderShell(value: Checkin = checkin) {
  return render(
    <PlannerShell
      checkin={value}
      items={items}
      week={week}
      tz={tz}
      now={NOW}
      itemForm={null}
      courses={[]}
    />,
  );
}

// 10:00 on the grid is (600 - 420) / 60 * 48 = 144px from the column top.
const DROP_Y = 144;

// jsdom has no DragEvent, so init fields such as clientY are dropped.
function dragAt(type: "dragOver" | "drop", target: Element, clientY: number) {
  const event = createEvent[type](target, { dataTransfer: dataTransfer() });
  Object.defineProperty(event, "clientY", { value: clientY });
  fireEvent(target, event);
}

function dropStepOnMonday() {
  fireEvent.dragStart(screen.getByLabelText("拖曳 寫摘要"), {
    dataTransfer: dataTransfer(),
  });
  const column = screen.getAllByTestId("day-column")[0]!;
  dragAt("dragOver", column, DROP_Y);
  dragAt("drop", column, DROP_Y);
}

describe("PlannerShell drag and drop", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows a ghost with the slot verdict while dragging", () => {
    renderShell();
    fireEvent.dragStart(screen.getByLabelText("拖曳 寫摘要"), {
      dataTransfer: dataTransfer(),
    });
    dragAt("dragOver", screen.getAllByTestId("day-column")[0]!, DROP_Y);
    // The week has no study window, so the slot is outside it.
    expect(screen.getByTestId("drag-ghost")).toHaveTextContent(
      "不在可讀書時段",
    );
  });

  it("places a dropped step at the snapped time", async () => {
    vi.mocked(placeBlockAction).mockResolvedValue({
      ok: true,
      data: { blockId: "b2" },
    });
    renderShell();
    dropStepOnMonday();
    const start = localToUtcMs("2026-11-16", "10:00", tz);
    await vi.waitFor(() =>
      expect(placeBlockAction).toHaveBeenCalledWith({
        itemId: "i1",
        stepId: "s1",
        start: new Date(start).toISOString(),
        end: new Date(start + 30 * 60_000).toISOString(),
        confirmed: false,
      }),
    );
  });

  it("asks for confirmation and re-submits with confirmed: true", async () => {
    vi.mocked(placeBlockAction).mockResolvedValueOnce({
      ok: false,
      needsConfirm: true,
      error: "會撞到 統計學（10:20–12:10）",
    });
    vi.mocked(placeBlockAction).mockResolvedValueOnce({
      ok: true,
      data: { blockId: "b2" },
    });
    renderShell();
    dropStepOnMonday();
    expect(
      await screen.findByText("會撞到 統計學（10:20–12:10）"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "仍要放" }));
    await vi.waitFor(() =>
      expect(placeBlockAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ confirmed: true }),
      ),
    );
    await vi.waitFor(() =>
      expect(screen.queryByRole("button", { name: "仍要放" })).toBeNull(),
    );
  });

  it("cancels a pending confirmation", async () => {
    vi.mocked(placeBlockAction).mockResolvedValue({
      ok: false,
      needsConfirm: true,
      error: "會撞到 統計學（10:20–12:10）",
    });
    renderShell();
    dropStepOnMonday();
    await userEvent.click(await screen.findByRole("button", { name: "取消" }));
    expect(screen.queryByText("會撞到 統計學（10:20–12:10）")).toBeNull();
  });

  it("shows a plain error without a confirm button", async () => {
    vi.mocked(placeBlockAction).mockResolvedValue({
      ok: false,
      error: "時段不能跨過午夜",
    });
    renderShell();
    dropStepOnMonday();
    expect(await screen.findByText("時段不能跨過午夜")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "仍要放" })).toBeNull();
  });

  it("shows a save error when the action throws", async () => {
    vi.mocked(placeBlockAction).mockRejectedValue(new Error("network"));
    renderShell();
    dropStepOnMonday();
    expect(
      await screen.findByText("儲存失敗，請重新整理後再試"),
    ).toBeInTheDocument();
  });

  it("moves a planned block to the dropped time", async () => {
    vi.mocked(moveBlockAction).mockResolvedValue({
      ok: true,
      data: { blockId: "b1" },
    });
    renderShell();
    const block = screen.getByText("複習").closest("[draggable]")!;
    fireEvent.dragStart(block, { dataTransfer: dataTransfer() });
    const column = screen.getAllByTestId("day-column")[0]!;
    dragAt("dragOver", column, DROP_Y);
    dragAt("drop", column, DROP_Y);
    const start = localToUtcMs("2026-11-16", "10:00", tz);
    await vi.waitFor(() =>
      expect(moveBlockAction).toHaveBeenCalledWith({
        blockId: "b1",
        start: new Date(start).toISOString(),
        end: new Date(start + 60 * 60_000).toISOString(),
        confirmed: false,
      }),
    );
  });

  it("marks a block done and deletes a block from its menu", async () => {
    vi.mocked(setBlockStatusAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    vi.mocked(deleteBlockAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    renderShell();
    await userEvent.click(screen.getByText("複習"));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "完成" }),
    );
    expect(setBlockStatusAction).toHaveBeenCalledWith("b1", "done");
    await userEvent.click(screen.getByText("複習"));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "刪除" }),
    );
    expect(deleteBlockAction).toHaveBeenCalledWith("b1");
  });
});

describe("PlannerShell calendar auto refresh", () => {
  beforeEach(() => {
    refresh.mockReset();
    vi.mocked(refreshStaleSourcesAction).mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("refreshes stale sources once on mount and refreshes the page when any updated", async () => {
    vi.mocked(refreshStaleSourcesAction).mockResolvedValue({
      ok: true,
      data: { refreshed: 1 },
    });
    renderShell();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(1);
  });

  it("leaves the page alone when nothing refreshed or the call fails", async () => {
    vi.mocked(refreshStaleSourcesAction).mockResolvedValueOnce({
      ok: true,
      data: { refreshed: 0 },
    });
    renderShell();
    await waitFor(() =>
      expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(1),
    );
    vi.mocked(refreshStaleSourcesAction).mockRejectedValueOnce(new Error("x"));
    renderShell();
    await waitFor(() =>
      expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(2),
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("checks again every 6 hours while open", async () => {
    vi.useFakeTimers();
    vi.mocked(refreshStaleSourcesAction).mockResolvedValue({
      ok: true,
      data: { refreshed: 0 },
    });
    const { unmount } = renderShell();
    await vi.advanceTimersByTimeAsync(6 * 3_600_000);
    expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(2);
    unmount();
    await vi.advanceTimersByTimeAsync(6 * 3_600_000);
    expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(2);
  });
});

describe("PlannerShell check-in panel", () => {
  const overdueCheckin: Checkin = {
    ...checkin,
    overdue: [
      {
        blockId: "b9",
        title: "複習",
        start: NOW - 7_200_000,
        end: NOW - 3_600_000,
        itemId: "i1",
        stepId: null,
      },
    ],
  };

  beforeEach(() => {
    vi.mocked(closeCheckinAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
  });

  it("stays closed unless it is the first visit of the day", () => {
    renderShell();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on its own on the first visit and closes with 知道了", async () => {
    renderShell({ ...checkin, autoOpen: true });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "知道了" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("reopens from the 明天 button, which counts overdue blocks", async () => {
    renderShell(overdueCheckin);
    await userEvent.click(screen.getByRole("button", { name: "明天 · 1" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("複習", { selector: "li span" })).toBeVisible();
  });
});
