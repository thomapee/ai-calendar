import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import {
  applyPreviewAction,
  cancelPreviewAction,
} from "@/app/actions/previews";
import type { Conflict } from "@/server/previews/previews";
import type { PreviewRowView } from "@/server/previews/view";
import { PreviewPanel } from "./preview-panel";

vi.mock("@/app/actions/previews");
const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const rows: PreviewRowView[] = [
  {
    index: 0,
    op: "add",
    title: "寫報告",
    toText: "11/14（六）09:30–10:30",
    reasons: [],
  },
  {
    index: 1,
    op: "move",
    title: "讀書",
    fromText: "11/13（五）19:00–20:00",
    toText: "11/16（一）09:30–10:30",
    reasons: [],
  },
  {
    index: 2,
    op: "remove",
    title: "複習",
    fromText: "11/15（日）15:00–16:00",
    reasons: [],
  },
];

const clash: Conflict = {
  index: 1,
  reasons: [{ status: "clash", message: "和「統計學」撞時間" }],
};
const missing: Conflict = {
  index: 2,
  reasons: [{ status: "missing", message: "這個時段已經不存在" }],
};

const onClose = vi.fn();
const onConflicts = vi.fn();

/** Holds the review state the way PlannerShell does. */
function Harness({
  conflicts: initial,
  token: initialToken,
}: {
  conflicts: Conflict[];
  token: string;
}) {
  const [review, setReview] = useState({
    conflicts: initial,
    token: initialToken,
  });
  return (
    <PreviewPanel
      preview={{ id: "p1", summary: "把讀書移到下週", rows }}
      conflicts={review.conflicts}
      token={review.token}
      onConflicts={(conflicts, token) => {
        onConflicts(conflicts, token);
        setReview({ conflicts, token });
      }}
      onClose={onClose}
    />
  );
}

const applyButton = () => screen.getByRole("button", { name: "套用" });

beforeEach(() => {
  vi.mocked(applyPreviewAction).mockReset();
  vi.mocked(cancelPreviewAction).mockReset();
  onClose.mockClear();
  router.refresh.mockClear();
  onConflicts.mockClear();
});

describe("PreviewPanel", () => {
  it("shows the summary, the rows and the hint", () => {
    render(<Harness conflicts={[]} token="" />);
    expect(screen.getByText("把讀書移到下週")).toBeInTheDocument();
    expect(screen.getByText(/新增/)).toHaveTextContent("寫報告");
    expect(screen.getByText(/新增/)).toHaveTextContent(
      "11/14（六）09:30–10:30",
    );
    const move = screen.getByText(/移動/);
    expect(move).toHaveTextContent("11/13（五）19:00–20:00");
    expect(move).toHaveTextContent("11/16（一）09:30–10:30");
    expect(screen.getByText(/刪除/)).toHaveTextContent("複習");
    expect(
      screen.getByText("想調整？直接告訴 AI 代理，例如「週六那段不要」。"),
    ).toBeInTheDocument();
  });

  it("enables 套用 when there are no conflicts", () => {
    render(<Harness conflicts={[]} token="" />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(applyButton()).toBeEnabled();
  });

  it("keeps 套用 disabled until the conflicts are acknowledged", async () => {
    const user = userEvent.setup();
    render(<Harness conflicts={[clash]} token="tok-1" />);
    expect(screen.getByText("和「統計學」撞時間")).toHaveClass("text-red-600");
    expect(applyButton()).toBeDisabled();
    const box = screen.getByRole("checkbox", {
      name: "我知道有衝突，仍要套用",
    });
    await user.click(box);
    expect(applyButton()).toBeEnabled();
    await user.click(box);
    expect(applyButton()).toBeDisabled();
  });

  it("sends the token of the conflicts shown, then closes", async () => {
    const user = userEvent.setup();
    vi.mocked(applyPreviewAction).mockResolvedValue({ ok: true });
    render(<Harness conflicts={[clash]} token="tok-1" />);
    await user.click(screen.getByRole("checkbox"));
    await user.click(applyButton());
    expect(applyPreviewAction).toHaveBeenCalledWith({
      previewId: "p1",
      acknowledged: "tok-1",
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("sends no token when there are no conflicts", async () => {
    const user = userEvent.setup();
    vi.mocked(applyPreviewAction).mockResolvedValue({ ok: true });
    render(<Harness conflicts={[]} token="" />);
    await user.click(applyButton());
    expect(applyPreviewAction).toHaveBeenCalledWith({
      previewId: "p1",
      acknowledged: null,
    });
  });

  it("re-renders the new conflicts on needsAck, unticks the box and sends the new token next", async () => {
    const user = userEvent.setup();
    vi.mocked(applyPreviewAction).mockResolvedValueOnce({
      ok: false,
      error: "行事曆已經變動，請重新確認衝突",
      conflicts: [
        clash,
        {
          index: 0,
          reasons: [{ status: "clash", message: "和「微積分」撞時間" }],
        },
      ],
      needsAck: "tok-2",
    });
    render(<Harness conflicts={[clash]} token="tok-1" />);
    await user.click(screen.getByRole("checkbox"));
    await user.click(applyButton());

    expect(screen.getByRole("alert")).toHaveTextContent(
      "行事曆已經變動，請重新確認衝突",
    );
    expect(screen.getByText("和「微積分」撞時間")).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(applyButton()).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();

    vi.mocked(applyPreviewAction).mockResolvedValueOnce({ ok: true });
    await user.click(screen.getByRole("checkbox"));
    await user.click(applyButton());
    expect(applyPreviewAction).toHaveBeenLastCalledWith({
      previewId: "p1",
      acknowledged: "tok-2",
    });
  });

  it("shows the conflicts it was given and their token, not any stored ones", async () => {
    // The server computed these from the calendar now; the panel must send their token.
    const user = userEvent.setup();
    vi.mocked(applyPreviewAction).mockResolvedValue({ ok: true });
    render(<Harness conflicts={[clash]} token="token-of-current" />);
    expect(screen.getByText("和「統計學」撞時間")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox"));
    await user.click(applyButton());
    expect(applyPreviewAction).toHaveBeenCalledWith({
      previewId: "p1",
      acknowledged: "token-of-current",
    });
  });

  it("labels a change that will be skipped", () => {
    render(<Harness conflicts={[missing]} token="tok" />);
    const row = screen.getByText(/刪除/);
    expect(row).toHaveTextContent("（將略過）");
    expect(
      within(row.closest("li") as HTMLElement).getByText("這個時段已經不存在"),
    ).toHaveClass("text-red-600");
    expect(screen.getByText(/新增/)).not.toHaveTextContent("（將略過）");
  });

  it("shows an error inline when apply fails", async () => {
    const user = userEvent.setup();
    vi.mocked(applyPreviewAction).mockResolvedValue({
      ok: false,
      error: "這份變更已經處理過了",
    });
    render(<Harness conflicts={[]} token="" />);
    await user.click(applyButton());
    expect(screen.getByRole("alert")).toHaveTextContent("這份變更已經處理過了");
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ["apply", "這份變更已被新的提議取代"],
    ["apply", "這份變更已經處理過了"],
    ["cancel", "這份變更已被新的提議取代"],
    ["cancel", "這份變更已經處理過了"],
  ])("refreshes the page when %s finds %s", async (action, error) => {
    const user = userEvent.setup();
    vi.mocked(applyPreviewAction).mockResolvedValue({ ok: false, error });
    vi.mocked(cancelPreviewAction).mockResolvedValue({ ok: false, error });
    render(<Harness conflicts={[]} token="" />);
    await user.click(
      screen.getByRole("button", {
        name: action === "apply" ? "套用" : "取消",
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(error);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not refresh on another failure", async () => {
    const user = userEvent.setup();
    vi.mocked(applyPreviewAction).mockResolvedValue({
      ok: false,
      error: "儲存失敗，請重新整理後再試",
    });
    render(<Harness conflicts={[]} token="" />);
    await user.click(applyButton());
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("cancels the preview, then closes", async () => {
    const user = userEvent.setup();
    vi.mocked(cancelPreviewAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    render(<Harness conflicts={[clash]} token="tok-1" />);
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(cancelPreviewAction).toHaveBeenCalledWith("p1");
    expect(applyPreviewAction).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("closes without deciding on 稍後再看", async () => {
    const user = userEvent.setup();
    render(<Harness conflicts={[]} token="" />);
    await user.click(screen.getByRole("button", { name: "稍後再看" }));
    expect(onClose).toHaveBeenCalled();
    expect(applyPreviewAction).not.toHaveBeenCalled();
    expect(cancelPreviewAction).not.toHaveBeenCalled();
  });

  it("drops the acknowledgement when the same preview gets new conflicts and a new token", async () => {
    const user = userEvent.setup();
    const props = {
      preview: { id: "p1", summary: "把讀書移到下週", rows },
      onConflicts: vi.fn(),
      onClose,
    };
    const { rerender } = render(
      <PreviewPanel {...props} conflicts={[clash]} token="tok-1" />,
    );
    await user.click(screen.getByRole("checkbox"));
    expect(applyButton()).toBeEnabled();

    const added: Conflict = {
      index: 0,
      reasons: [{ status: "clash", message: "和「微積分」撞時間" }],
    };
    rerender(
      <PreviewPanel {...props} conflicts={[clash, added]} token="tok-2" />,
    );
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(applyButton()).toBeDisabled();
    expect(applyPreviewAction).not.toHaveBeenCalled();

    vi.mocked(applyPreviewAction).mockResolvedValue({ ok: true });
    await user.click(screen.getByRole("checkbox"));
    await user.click(applyButton());
    expect(applyPreviewAction).toHaveBeenCalledWith({
      previewId: "p1",
      acknowledged: "tok-2",
    });
  });
});
