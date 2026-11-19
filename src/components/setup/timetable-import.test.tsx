import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  confirmTimetableDraftAction,
  discardDraftAction,
} from "@/app/actions/capture";
import { postCapture } from "@/components/planner/ai-client";
import { prepareImage } from "@/components/planner/image-prep";
import { TimetableImport } from "./timetable-import";

vi.mock("@/app/actions/capture");
vi.mock("@/components/planner/ai-client");
vi.mock("@/components/planner/image-prep");
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
beforeEach(() => {
  router.refresh.mockClear();
  vi.mocked(postCapture).mockReset();
});

const sessions = [
  {
    weekday: 1,
    start: "09:10",
    end: "10:00",
    courseName: "統計學",
    location: "A101",
  },
  {
    weekday: 3,
    start: "13:10",
    end: "15:00",
    courseName: "微積分",
    location: null,
  },
];

function setup(drafts = [{ id: "d1", sessions }]) {
  render(<TimetableImport drafts={drafts} />);
}

describe("TimetableImport", () => {
  beforeEach(() => {
    vi.mocked(confirmTimetableDraftAction).mockResolvedValue({
      ok: true,
      data: { courses: 2, sessions: 2 },
    });
    vi.mocked(discardDraftAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
  });

  it("shows the draft rows as editable fields", () => {
    setup();
    expect(screen.getAllByLabelText("課程名稱")[0]).toHaveValue("統計學");
    expect(screen.getAllByLabelText("星期")[1]).toHaveValue("3");
    expect(screen.getAllByLabelText("開始")[0]).toHaveValue("09:10");
    expect(screen.getAllByLabelText("教室")[0]).toHaveValue("A101");
    expect(screen.getAllByLabelText("教室")[1]).toHaveValue("");
  });

  it("sends the edited rows and omits removed ones", async () => {
    const user = userEvent.setup();
    setup();
    const name = screen.getAllByLabelText("課程名稱")[1] as HTMLElement;
    await user.clear(name);
    await user.type(name, "微積分二");
    await user.click(
      screen.getAllByRole("button", { name: "移除" })[0] as HTMLElement,
    );
    await user.click(screen.getByRole("button", { name: "加入課表" }));
    await waitFor(() =>
      expect(confirmTimetableDraftAction).toHaveBeenCalledWith({
        draftId: "d1",
        rows: [
          {
            courseName: "微積分二",
            weekday: 3,
            start: "13:10",
            end: "15:00",
            location: null,
          },
        ],
      }),
    );
    expect(
      await screen.findByText("已加入 2 門課、2 個上課時間"),
    ).toBeVisible();
  });

  it("shows the server error and keeps the rows", async () => {
    vi.mocked(confirmTimetableDraftAction).mockResolvedValue({
      ok: false,
      error: "節次時間不正確",
    });
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: "加入課表" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "節次時間不正確",
    );
    expect(screen.getAllByLabelText("課程名稱")).toHaveLength(2);
  });

  it("discards the draft", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: "捨棄" }));
    await waitFor(() => expect(discardDraftAction).toHaveBeenCalledWith("d1"));
  });

  it("captures a picked screenshot", async () => {
    vi.mocked(prepareImage).mockResolvedValue({
      ok: true,
      mediaType: "image/png",
      base64: "AAAA",
    });
    vi.mocked(postCapture).mockResolvedValue({ ok: true, data: null });
    const user = userEvent.setup();
    setup([]);
    await user.upload(
      screen.getByLabelText("從課表截圖匯入"),
      new File(["x"], "t.png", { type: "image/png" }),
    );
    await waitFor(() =>
      expect(postCapture).toHaveBeenCalledWith({
        image: { mediaType: "image/png", base64: "AAAA" },
      }),
    );
    expect(await screen.findByText("沒有找到課表")).toBeVisible();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("offers 重試 on a retryable failure and resends the same image", async () => {
    vi.mocked(prepareImage).mockResolvedValue({
      ok: true,
      mediaType: "image/png",
      base64: "AAAA",
    });
    vi.mocked(postCapture)
      .mockResolvedValueOnce({
        ok: false,
        code: "unavailable",
        error: "AI 暫時無法回應，請稍後再試",
        retryable: true,
      })
      .mockResolvedValueOnce({ ok: true, data: null });
    const user = userEvent.setup();
    setup([]);
    await user.upload(
      screen.getByLabelText("從課表截圖匯入"),
      new File(["x"], "t.png", { type: "image/png" }),
    );
    expect(
      await screen.findByText("AI 暫時無法回應，請稍後再試"),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "重試" }));
    expect(await screen.findByText("沒有找到課表")).toBeVisible();
    expect(postCapture).toHaveBeenCalledTimes(2);
    expect(vi.mocked(postCapture).mock.calls[1]).toEqual(
      vi.mocked(postCapture).mock.calls[0],
    );
    expect(screen.queryByRole("button", { name: "重試" })).toBeNull();
  });

  it("offers no 重試 on a failure that will not go away", async () => {
    vi.mocked(prepareImage).mockResolvedValue({
      ok: true,
      mediaType: "image/png",
      base64: "AAAA",
    });
    vi.mocked(postCapture).mockResolvedValue({
      ok: false,
      code: "bad_key",
      error: "DeepSeek API 金鑰無效",
      retryable: false,
    });
    const user = userEvent.setup();
    setup([]);
    await user.upload(
      screen.getByLabelText("從課表截圖匯入"),
      new File(["x"], "t.png", { type: "image/png" }),
    );
    expect(await screen.findByText("DeepSeek API 金鑰無效")).toBeVisible();
    expect(screen.queryByRole("button", { name: "重試" })).toBeNull();
  });

  it("refreshes the page when a timetable draft arrives", async () => {
    vi.mocked(prepareImage).mockResolvedValue({
      ok: true,
      mediaType: "image/png",
      base64: "AAAA",
    });
    vi.mocked(postCapture).mockResolvedValue({
      ok: true,
      data: {
        id: "d2",
        kind: "timetable",
        itemId: null,
        payload: { sessions },
        source: null,
        status: "pending",
        createdAt: "2026-11-16T04:00:00.000Z",
      },
    });
    const user = userEvent.setup();
    setup([]);
    await user.upload(
      screen.getByLabelText("從課表截圖匯入"),
      new File(["x"], "t.png", { type: "image/png" }),
    );
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  });
});
