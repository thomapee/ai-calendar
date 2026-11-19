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
import { addClassSkipAction } from "@/app/actions/setup";
import { refreshStaleSourcesAction } from "@/app/actions/calendar";
import { closeCheckinAction } from "@/app/actions/checkin";
import type { Checkin } from "@/server/planner/checkin";
import { localToUtcMs } from "@/lib/time";
import type { WeekData } from "@/lib/week-types";
import type { InboxItem } from "@/server/planner/items";
import { PlannerShell } from "./planner-shell";

vi.mock("@/app/actions/items");
vi.mock("@/app/actions/calendar");
vi.mock("@/app/actions/setup");
vi.mock("@/app/actions/checkin");
vi.mock("@/app/actions/capture");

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
        updatedAt: null,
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
      drafts={[]}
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

// Role queries with a name compute the accessible name of every matching
// element, which is slow in jsdom across the whole week grid and slower still
// under CPU load. Scope them to the notice bar so each attempt stays cheap.
async function findNotice() {
  return within(await screen.findByRole("alert"));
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
      "不在可安排時間內",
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
    const notice = await findNotice();
    await userEvent.click(notice.getByRole("button", { name: "仍要放" }));
    await vi.waitFor(() =>
      expect(placeBlockAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ confirmed: true }),
      ),
    );
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("cancels a pending confirmation", async () => {
    vi.mocked(placeBlockAction).mockResolvedValue({
      ok: false,
      needsConfirm: true,
      error: "會撞到 統計學（10:20–12:10）",
    });
    renderShell();
    dropStepOnMonday();
    const notice = await findNotice();
    await userEvent.click(notice.getByRole("button", { name: "取消" }));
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

function pointerAt(
  type: "pointerDown" | "pointerMove" | "pointerUp",
  target: Element,
  clientY: number,
) {
  const event = createEvent[type](target);
  Object.defineProperty(event, "clientY", { value: clientY });
  fireEvent(target, event);
}

function renderWeek(value: WeekData) {
  return render(
    <PlannerShell
      checkin={checkin}
      items={items}
      week={value}
      tz={tz}
      now={NOW}
      itemForm={null}
      courses={[]}
      drafts={[]}
    />,
  );
}

describe("PlannerShell resize and event menus", () => {
  const blockStart = localToUtcMs("2026-11-17", "19:00", tz);
  const isoAfter = (minutes: number) =>
    new Date(blockStart + minutes * 60_000).toISOString();

  beforeEach(() => {
    vi.mocked(moveBlockAction).mockReset();
    vi.mocked(moveBlockAction).mockResolvedValue({
      ok: true,
      data: { blockId: "b1" },
    });
  });

  it("resizes a block from its bottom handle, keeping the original start", async () => {
    renderShell();
    const handle = screen.getByTestId("resize-handle");
    // 24px is 30 minutes at 48px per hour.
    pointerAt("pointerDown", handle, 100);
    pointerAt("pointerMove", handle, 124);
    pointerAt("pointerUp", handle, 124);
    await vi.waitFor(() =>
      expect(moveBlockAction).toHaveBeenCalledWith({
        blockId: "b1",
        start: isoAfter(0),
        end: isoAfter(90),
        confirmed: false,
      }),
    );
  });

  it("never resizes below 15 minutes", async () => {
    renderShell();
    const handle = screen.getByTestId("resize-handle");
    pointerAt("pointerDown", handle, 100);
    pointerAt("pointerMove", handle, -500);
    pointerAt("pointerUp", handle, -500);
    await vi.waitFor(() =>
      expect(moveBlockAction).toHaveBeenCalledWith(
        expect.objectContaining({ end: isoAfter(15) }),
      ),
    );
  });

  it("sends nothing when the handle is released where it started", () => {
    renderShell();
    const handle = screen.getByTestId("resize-handle");
    pointerAt("pointerDown", handle, 100);
    pointerAt("pointerUp", handle, 100);
    expect(moveBlockAction).not.toHaveBeenCalled();
  });

  it("extends and shortens by 15 minutes from the menu", async () => {
    renderShell();
    await userEvent.click(screen.getByText("複習"));
    await userEvent.click(screen.getByRole("menuitem", { name: "延長 15 分" }));
    await vi.waitFor(() =>
      expect(moveBlockAction).toHaveBeenLastCalledWith({
        blockId: "b1",
        start: isoAfter(0),
        end: isoAfter(75),
        confirmed: false,
      }),
    );
    await userEvent.click(screen.getByText("複習"));
    await userEvent.click(screen.getByRole("menuitem", { name: "縮短 15 分" }));
    await vi.waitFor(() =>
      expect(moveBlockAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ end: isoAfter(45) }),
      ),
    );
  });

  it("disables 縮短 15 分 on a 15-minute block", async () => {
    renderWeek({
      ...week,
      events: [{ ...week.events[0]!, end: blockStart + 15 * 60_000 }],
    });
    await userEvent.click(screen.getByText("複習"));
    expect(screen.getByRole("menuitem", { name: "縮短 15 分" })).toBeDisabled();
  });

  it("sends a refused resize through the notice and confirm bar", async () => {
    vi.mocked(moveBlockAction).mockResolvedValueOnce({
      ok: false,
      needsConfirm: true,
      error: "會撞到 統計學（10:20–12:10）",
    });
    renderShell();
    await userEvent.click(screen.getByText("複習"));
    await userEvent.click(screen.getByRole("menuitem", { name: "延長 15 分" }));
    const notice = await findNotice();
    await userEvent.click(notice.getByRole("button", { name: "仍要放" }));
    await vi.waitFor(() =>
      expect(moveBlockAction).toHaveBeenLastCalledWith({
        blockId: "b1",
        start: isoAfter(0),
        end: isoAfter(75),
        confirmed: true,
      }),
    );
  });

  it("opens the menu with Enter, focuses its first item and closes with Escape", async () => {
    renderShell();
    const block = screen.getByRole("button", { name: /複習/ });
    block.focus();
    await userEvent.keyboard("{Enter}");
    const menu = screen.getByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "完成" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(block).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("returns focus to the event after a menu item is chosen", async () => {
    renderShell();
    const block = screen.getByRole("button", { name: /複習/ });
    await userEvent.click(block);
    await userEvent.click(screen.getByRole("menuitem", { name: "延長 15 分" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(block).toHaveFocus();
  });

  it("moves focus to the grid when the chosen event disappears", async () => {
    const { rerender, container } = renderShell();
    await userEvent.click(screen.getByText("複習"));
    await userEvent.click(screen.getByRole("menuitem", { name: "刪除" }));
    rerender(
      <PlannerShell
        checkin={checkin}
        items={items}
        week={{ ...week, events: [] }}
        tz={tz}
        now={NOW}
        itemForm={null}
        courses={[]}
        drafts={[]}
      />,
    );
    expect(container.querySelector("[tabindex='-1']")).toHaveFocus();
  });

  it("does not open the menu when the resize handle is pressed", () => {
    renderShell();
    const handle = screen.getByTestId("resize-handle");
    pointerAt("pointerDown", handle, 100);
    pointerAt("pointerUp", handle, 100);
    fireEvent.click(handle);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("Escape in an event menu leaves the open 明天 panel open", () => {
    renderShell({ ...checkin, autoOpen: true });
    const block = screen.getByRole("button", { name: /複習/, hidden: true });
    fireEvent.click(block);
    const item = within(screen.getByRole("menu", { hidden: true })).getByRole(
      "menuitem",
      { name: "完成", hidden: true },
    );
    fireEvent.keyDown(item, { key: "Escape" });
    expect(screen.queryByRole("menu", { hidden: true })).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes the menu on an outside click", async () => {
    renderShell();
    await userEvent.click(screen.getByText("複習"));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await userEvent.click(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("skips a single class occurrence from its menu", async () => {
    vi.mocked(addClassSkipAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    renderWeek({
      ...week,
      events: [
        {
          id: "s9:2026-11-18",
          sessionId: "s9",
          kind: "class",
          title: "統計學",
          start: localToUtcMs("2026-11-18", "10:20", tz),
          end: localToUtcMs("2026-11-18", "12:10", tz),
          color: null,
        },
      ],
    });
    await userEvent.click(screen.getByText("統計學"));
    await userEvent.click(screen.getByRole("menuitem", { name: "這次停課" }));
    expect(addClassSkipAction).toHaveBeenCalledWith({
      sessionId: "s9",
      date: "2026-11-18",
    });
  });
});

describe("PlannerShell drop edge cases", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows the server's midnight refusal for a drop that would pass 24:00", async () => {
    vi.mocked(placeBlockAction).mockResolvedValue({
      ok: false,
      error: "時段不能跨過午夜",
    });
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
    renderShell();
    fireEvent.dragStart(screen.getByLabelText("拖曳 寫摘要"), {
      dataTransfer: dataTransfer(),
    });
    const column = screen.getAllByTestId("day-column")[0]!;
    // 23:45 is (1425 - 420) / 60 * 48 = 804px; the 30-minute step would end at 00:15.
    dragAt("dragOver", column, 804);
    dragAt("drop", column, 804);
    expect(await screen.findByText("時段不能跨過午夜")).toBeInTheDocument();
  });

  it("ignores a drop when nothing is being dragged", () => {
    vi.mocked(placeBlockAction).mockClear();
    vi.mocked(moveBlockAction).mockClear();
    renderShell();
    dragAt("drop", screen.getAllByTestId("day-column")[0]!, 144);
    expect(placeBlockAction).not.toHaveBeenCalled();
    expect(moveBlockAction).not.toHaveBeenCalled();
  });
});

describe("PlannerShell calendar auto refresh", () => {
  const MINUTE = 60_000;
  const setVisibility = (state: DocumentVisibilityState) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  };

  beforeEach(() => {
    vi.mocked(refreshStaleSourcesAction).mockReset();
    vi.mocked(refreshStaleSourcesAction).mockResolvedValue({
      ok: true,
      data: { refreshed: 1 },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    setVisibility("visible");
  });

  it("checks stale sources once on mount and leaves re-rendering to the action", async () => {
    renderShell();
    await waitFor(() =>
      expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(1),
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("stays silent when the check fails", async () => {
    vi.mocked(refreshStaleSourcesAction).mockRejectedValueOnce(new Error("x"));
    renderShell();
    await waitFor(() =>
      expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(1),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("checks again every 30 minutes while open", async () => {
    vi.useFakeTimers();
    const { unmount } = renderShell();
    await vi.advanceTimersByTimeAsync(29 * MINUTE);
    expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(2);
    unmount();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(2);
  });

  it("checks again when the window becomes visible", async () => {
    const { unmount } = renderShell();
    await waitFor(() =>
      expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(1),
    );
    setVisibility("hidden");
    expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(1);
    setVisibility("visible");
    await waitFor(() =>
      expect(refreshStaleSourcesAction).toHaveBeenCalledTimes(2),
    );
    unmount();
    setVisibility("hidden");
    setVisibility("visible");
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
