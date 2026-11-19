import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { refreshStaleSourcesAction } from "@/app/actions/calendar";
import { applyPreviewAction } from "@/app/actions/previews";
import type { WeekData } from "@/lib/week-types";
import type { Checkin } from "@/server/planner/checkin";
import type { PreviewView } from "@/server/previews/view";
import { PlannerShell } from "./planner-shell";

vi.mock("@/app/actions/items");
vi.mock("@/app/actions/calendar");
vi.mock("@/app/actions/setup");
vi.mock("@/app/actions/checkin");
vi.mock("@/app/actions/capture");
vi.mock("@/app/actions/previews");

const { refresh, replace, push, router } = vi.hoisted(() => {
  const refresh = vi.fn();
  const replace = vi.fn();
  const push = vi.fn();
  return { refresh, replace, push, router: { refresh, replace, push } };
});
vi.mock("next/navigation", () => ({ useRouter: () => router }));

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
  windows: [],
  semesterSet: true,
  semesterWeek: 10,
  events: [],
};
const checkin: Checkin = {
  today: "2026-11-16",
  tomorrow: "2026-11-17",
  autoOpen: false,
  tomorrowEvents: [],
  dueSoon: [],
  overdue: [],
};

const iso = (date: string, time: string) => `${date}T${time}:00+08:00`;
const view: PreviewView = {
  id: "p1",
  summary: "把讀書移到下週",
  rows: [
    {
      index: 0,
      op: "add",
      title: "寫報告",
      toText: "11/18（三）09:00–10:00",
      to: {
        start: iso("2026-11-18", "09:00"),
        end: iso("2026-11-18", "10:00"),
      },
      reasons: [{ status: "clash", message: "和「統計學」撞時間" }],
    },
  ],
  conflicts: [
    { index: 0, reasons: [{ status: "clash", message: "和「統計學」撞時間" }] },
  ],
  token: "tok-now",
};

function renderShell(
  extra: Partial<React.ComponentProps<typeof PlannerShell>> = {},
) {
  return render(
    <PlannerShell
      checkin={checkin}
      items={[]}
      week={week}
      tz={tz}
      now={NOW}
      itemForm={null}
      courses={[]}
      drafts={[]}
      {...extra}
    />,
  );
}

beforeEach(() => {
  vi.mocked(refreshStaleSourcesAction).mockResolvedValue({
    ok: true,
    data: { refreshed: 0 },
  });
  vi.mocked(applyPreviewAction).mockReset();
  refresh.mockClear();
  replace.mockClear();
  push.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ previewId: null, stamp: "" }),
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("PlannerShell preview", () => {
  it("shows nothing about previews when none is pending", () => {
    renderShell();
    expect(screen.queryByRole("button", { name: "查看" })).toBeNull();
    expect(screen.queryByRole("button", { name: "套用" })).toBeNull();
  });

  it("links to the AI 代理 tab", () => {
    renderShell();
    expect(screen.getByRole("link", { name: "AI 代理" })).toHaveAttribute(
      "href",
      "/agent",
    );
  });

  it("keeps polling the agent stamp while the preview panel is open", async () => {
    vi.useFakeTimers();
    try {
      renderShell({ pendingPreview: { id: "p1", count: 1 }, preview: view });
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(vi.mocked(fetch)).toHaveBeenCalledWith(
        "/api/agent/stamp",
        expect.anything(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the banner for a pending preview that is not open", () => {
    renderShell({ pendingPreview: { id: "p1", count: 2 } });
    expect(
      screen.getByText("AI 代理提出了 2 項行事曆變更"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "套用" })).toBeNull();
  });

  it("opens the panel and draws its ghosts in the week on screen", () => {
    renderShell({
      pendingPreview: { id: "p1", count: 1 },
      preview: view,
    });
    expect(screen.getByText("把讀書移到下週")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "查看" })).toBeNull();
    const ghost = screen.getByTestId("preview-ghost");
    expect(ghost).toHaveTextContent("寫報告");
    expect(ghost).toHaveClass("border-red-500");
  });

  it("keeps the preview open when moving between weeks", () => {
    renderShell({ pendingPreview: { id: "p1", count: 1 }, preview: view });
    expect(screen.getByRole("link", { name: "上一週" })).toHaveAttribute(
      "href",
      "/?week=2026-11-09&preview=p1",
    );
    expect(screen.getByRole("link", { name: "下一週" })).toHaveAttribute(
      "href",
      "/?week=2026-11-23&preview=p1",
    );
    expect(screen.getByRole("link", { name: "本週" })).toHaveAttribute(
      "href",
      "/?week=2026-11-16&preview=p1",
    );
  });

  it("sends the token the server computed for the conflicts it shows", async () => {
    const user = userEvent.setup();
    vi.mocked(applyPreviewAction).mockResolvedValue({ ok: true });
    renderShell({ pendingPreview: { id: "p1", count: 1 }, preview: view });
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "套用" }));
    expect(applyPreviewAction).toHaveBeenCalledWith({
      previewId: "p1",
      acknowledged: "tok-now",
    });
  });

  it("leaves the preview URL after applying", async () => {
    const user = userEvent.setup();
    vi.mocked(applyPreviewAction).mockResolvedValue({ ok: true });
    renderShell({
      pendingPreview: { id: "p1", count: 1 },
      preview: { ...view, conflicts: [], token: "" },
    });
    await user.click(screen.getByRole("button", { name: "套用" }));
    expect(refresh).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("/?week=2026-11-16");
  });

  it("shows the error for a preview that cannot be opened", () => {
    renderShell({ previewError: "這份變更已被新的提議取代" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "這份變更已被新的提議取代",
    );
    expect(screen.queryByRole("button", { name: "套用" })).toBeNull();
  });
});
