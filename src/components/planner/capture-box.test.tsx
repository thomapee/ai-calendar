import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { postCapture } from "./ai-client";
import { CaptureBox } from "./capture-box";
import type * as ImagePrep from "./image-prep";

vi.mock("@/app/actions/capture");
vi.mock("./ai-client");
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

// The browser decode and canvas services do not exist in jsdom; fake them here.
const fake = vi.hoisted(() => ({
  dims: { width: 100, height: 100 },
  jpeg: null as Blob | null,
}));
vi.mock("./image-prep", async (importOriginal) => {
  const real = await importOriginal<typeof ImagePrep>();
  return {
    ...real,
    prepareImage: (file: File) =>
      real.prepareImage(file, {
        decode: () => Promise.resolve(fake.dims),
        toJpeg: () => Promise.resolve(fake.jpeg),
      }),
  };
});

const NOW = Date.parse("2026-11-16T04:00:00Z");
const MB = 1024 * 1024;
const file = (type = "image/png", size = 3, name = "shot") =>
  new File([new Uint8Array(size)], name, { type });
const settle = () => new Promise((r) => setTimeout(r, 20));
const THREE_ZERO_BYTES = "AAAA";
const NO_CAPTURE = { ok: true, data: null } as const;

function renderBox() {
  return render(
    <CaptureBox courses={[]} tz="Asia/Taipei" now={NOW} drafts={[]} />,
  );
}

/** Returns false when a listener called preventDefault. */
function paste(target: Element, files: File[], text = "") {
  return fireEvent.paste(target, {
    clipboardData: {
      files,
      types: files.length ? ["Files"] : ["text/plain"],
      getData: () => text,
    },
  });
}

function drop(files: File[]) {
  fireEvent.drop(document.body, {
    dataTransfer: { files, types: ["Files"] },
  });
}

describe("CaptureBox", () => {
  beforeEach(() => {
    fake.dims = { width: 100, height: 100 };
    fake.jpeg = new Blob(["x"]);
    router.refresh.mockClear();
    vi.mocked(postCapture).mockResolvedValue(NO_CAPTURE);
  });

  it("links to the settings page when a timetable draft is waiting", () => {
    render(
      <CaptureBox
        courses={[]}
        tz="Asia/Taipei"
        now={NOW}
        drafts={[]}
        hasTimetableDraft
      />,
    );
    expect(
      screen.getByRole("link", { name: "到設定檢查課表" }),
    ).toHaveAttribute("href", "/settings");
  });

  it("shows no timetable link by default", () => {
    renderBox();
    expect(screen.queryByRole("link", { name: "到設定檢查課表" })).toBeNull();
  });

  describe("text", () => {
    it("sends the typed text and clears the box", async () => {
      const user = userEvent.setup();
      renderBox();
      await user.type(screen.getByLabelText("要丟給 AI 的內容"), "週五交報告");
      await user.click(screen.getByRole("button", { name: "丟給 AI" }));
      expect(postCapture).toHaveBeenCalledWith({ text: "週五交報告" });
      await waitFor(() =>
        expect(screen.getByLabelText("要丟給 AI 的內容")).toHaveValue(""),
      );
    });

    it("refreshes the page when a draft arrives", async () => {
      const user = userEvent.setup();
      vi.mocked(postCapture).mockResolvedValue({
        ok: true,
        data: {
          id: "d1",
          kind: "item",
          itemId: null,
          payload: { items: [] },
          source: { text: "週五交報告" },
          status: "pending",
          createdAt: "2026-11-16T04:00:00.000Z",
        },
      });
      renderBox();
      await user.type(screen.getByLabelText("要丟給 AI 的內容"), "週五交報告");
      await user.click(screen.getByRole("button", { name: "丟給 AI" }));
      await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    });

    it("says so when nothing was found", async () => {
      const user = userEvent.setup();
      renderBox();
      await user.type(screen.getByLabelText("要丟給 AI 的內容"), "哈囉");
      await user.click(screen.getByRole("button", { name: "丟給 AI" }));
      expect(
        await screen.findByText("沒有找到需要處理的事項"),
      ).toBeInTheDocument();
    });

    it("shows AI 處理中… and disables every control while pending", async () => {
      const user = userEvent.setup();
      let finish!: (v: typeof NO_CAPTURE) => void;
      vi.mocked(postCapture).mockReturnValue(new Promise((r) => (finish = r)));
      renderBox();
      await user.type(screen.getByLabelText("要丟給 AI 的內容"), "x");
      await user.click(screen.getByRole("button", { name: "丟給 AI" }));
      expect(await screen.findByText("AI 處理中…")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "丟給 AI" })).toBeDisabled();
      expect(screen.getByLabelText("要丟給 AI 的內容")).toBeDisabled();
      expect(screen.getByLabelText("選擇圖片")).toBeDisabled();
      finish(NO_CAPTURE);
      await waitFor(() =>
        expect(screen.queryByText("AI 處理中…")).not.toBeInTheDocument(),
      );
    });

    it("keeps the text on a retryable failure and 重試 resends it", async () => {
      const user = userEvent.setup();
      vi.mocked(postCapture).mockResolvedValueOnce({
        ok: false,
        code: "unavailable",
        error: "AI 暫時無法回應，請稍後再試",
        retryable: true,
      });
      renderBox();
      await user.type(screen.getByLabelText("要丟給 AI 的內容"), "週五交報告");
      await user.click(screen.getByRole("button", { name: "丟給 AI" }));
      expect(
        await screen.findByText("AI 暫時無法回應，請稍後再試"),
      ).toBeInTheDocument();
      expect(screen.getByLabelText("要丟給 AI 的內容")).toHaveValue(
        "週五交報告",
      );
      await user.click(screen.getByRole("button", { name: "重試" }));
      expect(postCapture).toHaveBeenCalledTimes(2);
      expect(postCapture).toHaveBeenLastCalledWith({ text: "週五交報告" });
      await waitFor(() =>
        expect(
          screen.queryByText("AI 暫時無法回應，請稍後再試"),
        ).not.toBeInTheDocument(),
      );
    });

    it("links to the settings page when there is no key", async () => {
      const user = userEvent.setup();
      vi.mocked(postCapture).mockResolvedValue({
        ok: false,
        code: "no_key",
        error: "尚未設定 DeepSeek API 金鑰",
        retryable: false,
      });
      renderBox();
      await user.type(screen.getByLabelText("要丟給 AI 的內容"), "x");
      await user.click(screen.getByRole("button", { name: "丟給 AI" }));
      expect(
        await screen.findByText("尚未設定 DeepSeek API 金鑰"),
      ).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "前往設定" })).toHaveAttribute(
        "href",
        "/settings",
      );
      expect(
        screen.queryByRole("button", { name: "重試" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("images", () => {
    it("captures an image pasted anywhere on the page", async () => {
      renderBox();
      paste(document.body, [file()]);
      await waitFor(() =>
        expect(postCapture).toHaveBeenCalledWith({
          image: { mediaType: "image/png", base64: THREE_ZERO_BYTES },
        }),
      );
    });

    it("captures an image pasted into the capture textarea", async () => {
      renderBox();
      paste(screen.getByLabelText("要丟給 AI 的內容"), [file()]);
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(1));
    });

    it("leaves pasted text in the textarea alone", async () => {
      renderBox();
      const notPrevented = paste(
        screen.getByLabelText("要丟給 AI 的內容"),
        [],
        "一些文字",
      );
      await settle();
      expect(notPrevented).toBe(true);
      expect(postCapture).not.toHaveBeenCalled();
    });

    it("leaves an image that came with text alone in the textarea", async () => {
      renderBox();
      const notPrevented = paste(
        screen.getByLabelText("要丟給 AI 的內容"),
        [file()],
        "A1	B1",
      );
      await settle();
      expect(notPrevented).toBe(true);
      expect(postCapture).not.toHaveBeenCalled();
    });

    it("ignores an image pasted into a plaintext-only contenteditable", async () => {
      render(
        <>
          <div contentEditable="plaintext-only" data-testid="rich" />
          <CaptureBox courses={[]} tz="Asia/Taipei" now={NOW} drafts={[]} />
        </>,
      );
      const notPrevented = paste(screen.getByTestId("rich"), [file()]);
      await settle();
      expect(notPrevented).toBe(true);
      expect(postCapture).not.toHaveBeenCalled();
    });

    it("keeps 丟給 AI disabled while the text is blank", async () => {
      const user = userEvent.setup();
      renderBox();
      expect(screen.getByRole("button", { name: "丟給 AI" })).toBeDisabled();
      await user.type(screen.getByLabelText("要丟給 AI 的內容"), "  ");
      expect(screen.getByRole("button", { name: "丟給 AI" })).toBeDisabled();
      await user.type(screen.getByLabelText("要丟給 AI 的內容"), "x");
      expect(screen.getByRole("button", { name: "丟給 AI" })).toBeEnabled();
    });

    it("keeps one live region mounted and changes only its text", async () => {
      const user = userEvent.setup();
      renderBox();
      const region = screen.getByRole("status");
      expect(region).toHaveTextContent("");
      await user.type(screen.getByLabelText("要丟給 AI 的內容"), "x");
      await user.click(screen.getByRole("button", { name: "丟給 AI" }));
      await screen.findByText("沒有找到需要處理的事項");
      expect(screen.getByRole("status")).toBe(region);
    });

    it("ignores an image pasted into another field", async () => {
      render(
        <>
          <input aria-label="其他欄位" />
          <CaptureBox courses={[]} tz="Asia/Taipei" now={NOW} drafts={[]} />
        </>,
      );
      const notPrevented = paste(screen.getByLabelText("其他欄位"), [file()]);
      await settle();
      expect(notPrevented).toBe(true);
      expect(postCapture).not.toHaveBeenCalled();
    });

    it("rejects a GIF with the type message and no call", async () => {
      renderBox();
      paste(document.body, [file("image/gif")]);
      expect(
        await screen.findByText("只支援 PNG、JPEG、WebP 圖片"),
      ).toBeInTheDocument();
      expect(postCapture).not.toHaveBeenCalled();
    });

    it("rejects a 5000x1000 image as too tall", async () => {
      fake.dims = { width: 5000, height: 1000 };
      renderBox();
      paste(document.body, [file()]);
      expect(
        await screen.findByText("圖片太長，請分段截圖"),
      ).toBeInTheDocument();
      expect(postCapture).not.toHaveBeenCalled();
    });

    it("re-encodes a 5 MB image under 4 MB", async () => {
      fake.dims = { width: 3000, height: 2000 };
      renderBox();
      paste(document.body, [file("image/png", 5 * MB)]);
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(1));
      const sent = vi.mocked(postCapture).mock.calls[0]![0] as {
        image: { mediaType: string; base64: string };
      };
      expect(sent.image.mediaType).toBe("image/jpeg");
      expect(atob(sent.image.base64).length).toBeLessThan(4 * MB);
    });

    it("captures dropped images one after another", async () => {
      let finish!: (v: typeof NO_CAPTURE) => void;
      vi.mocked(postCapture).mockReturnValueOnce(
        new Promise((r) => (finish = r)),
      );
      renderBox();
      drop([file(), file("image/jpeg")]);
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(1));
      await new Promise((r) => setTimeout(r, 20));
      expect(postCapture).toHaveBeenCalledTimes(1);
      finish(NO_CAPTURE);
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(2));
      expect(vi.mocked(postCapture).mock.calls[1]![0]).toMatchObject({
        image: { mediaType: "image/jpeg" },
      });
    });

    it("skips a bad file, keeps going and names it in the errors", async () => {
      renderBox();
      drop([
        file("image/gif", 3, "a.gif"),
        file("image/png", 3, "b.png"),
        file("image/jpeg", 3, "c.jpg"),
      ]);
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(2));
      expect(await screen.findByText("a.gif")).toBeInTheDocument();
      expect(
        screen.getByText("只支援 PNG、JPEG、WebP 圖片"),
      ).toBeInTheDocument();
    });

    it("resumes the whole queue from the failed file on 重試", async () => {
      const user = userEvent.setup();
      vi.mocked(postCapture).mockResolvedValueOnce({
        ok: false,
        code: "unavailable",
        error: "AI 暫時無法回應，請稍後再試",
        retryable: true,
      });
      renderBox();
      drop([
        file("image/png", 3, "a.png"),
        file("image/jpeg", 3, "b.jpg"),
        file("image/webp", 3, "c.webp"),
      ]);
      await screen.findByRole("button", { name: "重試" });
      expect(postCapture).toHaveBeenCalledTimes(1);
      await user.click(screen.getByRole("button", { name: "重試" }));
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(4));
      const types = vi
        .mocked(postCapture)
        .mock.calls.map(
          (c) => (c[0] as { image: { mediaType: string } }).image.mediaType,
        );
      expect(types).toEqual([
        "image/png",
        "image/png",
        "image/jpeg",
        "image/webp",
      ]);
    });

    it("continues past a per-file server failure and names the file", async () => {
      vi.mocked(postCapture).mockResolvedValueOnce({
        ok: false,
        code: "bad_image",
        error: "圖片無法讀取，請換一張截圖",
        retryable: false,
      });
      renderBox();
      drop([file("image/png", 3, "a.png"), file("image/jpeg", 3, "b.jpg")]);
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(2));
      const list = await screen.findByRole("alert");
      expect(list).toHaveTextContent("a.png");
      expect(list).toHaveTextContent("圖片無法讀取，請換一張截圖");
    });

    it("stops on an account failure and says how many files were left", async () => {
      vi.mocked(postCapture).mockResolvedValueOnce({
        ok: false,
        code: "bad_key",
        error: "DeepSeek API 金鑰無效",
        retryable: false,
      });
      renderBox();
      drop([
        file("image/png", 3, "a.png"),
        file("image/jpeg", 3, "b.jpg"),
        file("image/webp", 3, "c.webp"),
      ]);
      expect(
        await screen.findByText("其餘 2 個檔案未處理"),
      ).toBeInTheDocument();
      expect(postCapture).toHaveBeenCalledTimes(1);
    });

    it("keeps file errors when 重試 resumes the queue", async () => {
      const user = userEvent.setup();
      vi.mocked(postCapture).mockResolvedValueOnce({
        ok: false,
        code: "unavailable",
        error: "AI 暫時無法回應，請稍後再試",
        retryable: true,
      });
      renderBox();
      drop([file("image/gif", 3, "a.gif"), file("image/png", 3, "b.png")]);
      await user.click(await screen.findByRole("button", { name: "重試" }));
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(2));
      expect(screen.getByText("a.gif")).toBeInTheDocument();
    });

    it("announces skipped files in an alert", async () => {
      renderBox();
      drop([file("image/gif", 3, "a.gif")]);
      expect(await screen.findByRole("alert")).toHaveTextContent("a.gif");
    });

    it("queues a paste that arrives while busy", async () => {
      let finish!: (v: typeof NO_CAPTURE) => void;
      vi.mocked(postCapture).mockReturnValueOnce(
        new Promise((r) => (finish = r)),
      );
      renderBox();
      paste(document.body, [file("image/png")]);
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(1));
      paste(document.body, [file("image/jpeg")]);
      await settle();
      expect(postCapture).toHaveBeenCalledTimes(1);
      finish(NO_CAPTURE);
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(2));
      expect(vi.mocked(postCapture).mock.calls[1]![0]).toMatchObject({
        image: { mediaType: "image/jpeg" },
      });
    });

    it("shows a drop overlay while files are dragged over the window", () => {
      renderBox();
      const over = { dataTransfer: { types: ["Files"] } };
      fireEvent.dragEnter(document.body, over);
      expect(screen.getByText("放開以丟給 AI")).toBeInTheDocument();
      fireEvent.dragLeave(document.body, over);
      expect(screen.queryByText("放開以丟給 AI")).not.toBeInTheDocument();
    });

    it("does not react to a drag of planner text", () => {
      renderBox();
      fireEvent.dragEnter(document.body, {
        dataTransfer: { types: ["text/plain"] },
      });
      expect(screen.queryByText("放開以丟給 AI")).not.toBeInTheDocument();
    });

    it("captures a file chosen with the picker", async () => {
      const user = userEvent.setup();
      renderBox();
      const input = screen.getByLabelText("選擇圖片");
      expect(input).toHaveAttribute(
        "accept",
        "image/png,image/jpeg,image/webp",
      );
      await user.upload(input, file());
      await waitFor(() => expect(postCapture).toHaveBeenCalledTimes(1));
    });
  });
});
