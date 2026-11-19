import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  confirmSplitDraftAction,
  discardDraftAction,
} from "@/app/actions/capture";
import { postSplit } from "./ai-client";
import { SplitButton, SplitDraft } from "./split-draft";

vi.mock("@/app/actions/capture");
vi.mock("./ai-client");
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const DRAFT = {
  id: "d1",
  steps: [
    { title: "找資料", minutes: 60 },
    { title: "寫初稿", minutes: 90 },
    { title: "繳交", minutes: 10 },
  ],
};

describe("SplitDraft", () => {
  beforeEach(() => {
    vi.mocked(confirmSplitDraftAction).mockResolvedValue({ ok: true, data: 3 });
    vi.mocked(discardDraftAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
  });

  it("sends the edited steps", async () => {
    const user = userEvent.setup();
    render(<SplitDraft draft={DRAFT} />);
    const title = screen.getByLabelText("步驟 1 名稱");
    await user.clear(title);
    await user.type(title, "讀文獻");
    const minutes = screen.getByLabelText("步驟 2 分鐘");
    await user.clear(minutes);
    await user.type(minutes, "45");
    await user.click(screen.getByRole("button", { name: "移除步驟 3" }));
    await user.click(screen.getByRole("button", { name: "加入步驟" }));
    expect(confirmSplitDraftAction).toHaveBeenCalledWith({
      draftId: "d1",
      steps: [
        { title: "讀文獻", minutes: 60 },
        { title: "寫初稿", minutes: 45 },
      ],
    });
  });

  it("confirms with 加入步驟 and has no 加入待安排 or add-row button", () => {
    render(<SplitDraft draft={DRAFT} />);
    expect(screen.getByRole("button", { name: "加入步驟" })).toHaveAttribute(
      "type",
      "submit",
    );
    expect(screen.queryByRole("button", { name: "加入待安排" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "加入步驟" })).toHaveLength(1);
  });

  it("refuses to send fewer than 2 steps", async () => {
    const user = userEvent.setup();
    render(<SplitDraft draft={DRAFT} />);
    await user.click(screen.getByRole("button", { name: "移除步驟 3" }));
    await user.click(screen.getByRole("button", { name: "移除步驟 2" }));
    await user.click(screen.getByRole("button", { name: "加入步驟" }));
    expect(screen.getByRole("alert")).toHaveTextContent("至少需要 2 個步驟");
    expect(confirmSplitDraftAction).not.toHaveBeenCalled();
  });

  it("shows the server error", async () => {
    vi.mocked(confirmSplitDraftAction).mockResolvedValue({
      ok: false,
      error: "這份草稿已經處理過了",
    });
    const user = userEvent.setup();
    render(<SplitDraft draft={DRAFT} />);
    await user.click(screen.getByRole("button", { name: "加入步驟" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "這份草稿已經處理過了",
    );
  });

  it("discards the draft", async () => {
    const user = userEvent.setup();
    render(<SplitDraft draft={DRAFT} />);
    await user.click(screen.getByRole("button", { name: "捨棄" }));
    expect(discardDraftAction).toHaveBeenCalledWith("d1");
  });
});

const SPLIT = {
  id: "d1",
  kind: "split" as const,
  itemId: "i1",
  payload: { steps: DRAFT.steps },
  source: null,
  status: "pending" as const,
  createdAt: "2026-11-16T04:00:00.000Z",
};

describe("SplitButton", () => {
  beforeEach(() => router.refresh.mockClear());

  it("shows AI 處理中… while the call runs", async () => {
    let resolve: (v: Awaited<ReturnType<typeof postSplit>>) => void = () => {};
    vi.mocked(postSplit).mockReturnValue(new Promise((r) => (resolve = r)));
    const user = userEvent.setup();
    render(<SplitButton itemId="i1" />);
    await user.click(screen.getByRole("button", { name: "拆成步驟" }));
    expect(await screen.findByText("AI 處理中…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "拆成步驟" })).toBeDisabled();
    resolve({ ok: true, data: SPLIT });
    await vi.waitFor(() =>
      expect(screen.queryByText("AI 處理中…")).not.toBeInTheDocument(),
    );
    expect(postSplit).toHaveBeenCalledWith("i1");
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("shows a retryable failure with 重試", async () => {
    vi.mocked(postSplit)
      .mockResolvedValueOnce({
        ok: false,
        code: "unavailable",
        error: "AI 暫時無法回應，請稍後再試",
        retryable: true,
      })
      .mockResolvedValueOnce({ ok: true, data: SPLIT });
    const user = userEvent.setup();
    render(<SplitButton itemId="i1" />);
    await user.click(screen.getByRole("button", { name: "拆成步驟" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "AI 暫時無法回應",
    );
    await user.click(screen.getByRole("button", { name: "重試" }));
    expect(postSplit).toHaveBeenCalledTimes(2);
    await vi.waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
  });

  it("links to /settings without a key and offers no retry", async () => {
    vi.mocked(postSplit).mockResolvedValue({
      ok: false,
      code: "no_key",
      error: "尚未設定 DeepSeek API 金鑰",
      retryable: false,
    });
    const user = userEvent.setup();
    render(<SplitButton itemId="i1" />);
    await user.click(screen.getByRole("button", { name: "拆成步驟" }));
    expect(
      await screen.findByRole("link", { name: "前往設定" }),
    ).toHaveAttribute("href", "/settings");
    expect(screen.queryByRole("button", { name: "重試" })).toBeNull();
  });
});
