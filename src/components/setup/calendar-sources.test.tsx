import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  addSourceAction,
  deleteSourceAction,
  refreshSourceAction,
  reuploadSourceAction,
} from "@/app/actions/calendar";
import type { Source } from "@/server/ics/sources";
import { CalendarSources } from "./calendar-sources";

vi.mock("@/app/actions/calendar");

const tz = "Asia/Taipei";
const urlSource: Source = {
  id: "s1",
  label: "NTU COOL",
  kind: "ics_url",
  role: "deadlines",
  url: "https://example.com/a.ics",
  lastRefreshed: "2026-11-05T06:30:00.000Z",
  lastError: "無法連線",
  createdAt: "2026-11-01T00:00:00.000Z",
};
const fileSource: Source = {
  ...urlSource,
  id: "s2",
  label: "課表",
  kind: "ics_file",
  role: "busy",
  url: null,
  lastRefreshed: null,
  lastError: null,
};
const summary = { added: 2, updated: 1, removed: 0, warnings: ["略過 1 筆"] };

/** An .ics file that claims one byte over the 5 MB upload cap. */
function oversizedFile(): File {
  const file = new File(["BEGIN:VCALENDAR"], "big.ics", {
    type: "text/calendar",
  });
  Object.defineProperty(file, "size", { value: 5 * 1024 * 1024 + 1 });
  return file;
}

beforeEach(() => vi.resetAllMocks());

describe("CalendarSources", () => {
  it("lists sources with role, last update and error, and the right button", () => {
    render(<CalendarSources sources={[urlSource, fileSource]} tz={tz} />);
    const [urlRow, fileRow] = screen.getAllByRole("listitem");
    expect(within(urlRow!).getByText("當作截止")).toBeInTheDocument();
    expect(within(fileRow!).getByText("當作佔用時間")).toBeInTheDocument();
    expect(screen.getByText("上次更新：11/5 14:30")).toBeInTheDocument();
    expect(screen.getByText("尚未更新")).toBeInTheDocument();
    expect(screen.getByText("無法連線")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "立即更新" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "重新上傳" })).toHaveLength(1);
  });

  it("adds a URL source and shows the summary and warnings", async () => {
    vi.mocked(addSourceAction).mockResolvedValue({
      ok: true,
      data: { id: "n", summary },
    });
    render(<CalendarSources sources={[]} tz={tz} />);
    expect(
      screen.getByText(
        "例如 NTU COOL 的行事曆訂閱網址，或 Google 日曆的「iCal 格式的私人網址」。",
      ),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("名稱"), "NTU COOL");
    await userEvent.selectOptions(screen.getByLabelText("類型"), "deadlines");
    await userEvent.type(
      screen.getByLabelText("網址"),
      "https://example.com/a.ics",
    );
    await userEvent.click(screen.getByRole("button", { name: "匯入" }));
    expect(addSourceAction).toHaveBeenCalledWith({
      label: "NTU COOL",
      role: "deadlines",
      url: "https://example.com/a.ics",
    });
    expect(
      await screen.findByText("新增 2、更新 1、移除 0"),
    ).toBeInTheDocument();
    expect(screen.getByText("略過 1 筆")).toBeInTheDocument();
  });

  it("passes an uploaded file's text as fileText", async () => {
    vi.mocked(addSourceAction).mockResolvedValue({
      ok: true,
      data: { id: "n", summary },
    });
    render(<CalendarSources sources={[]} tz={tz} />);
    await userEvent.type(screen.getByLabelText("名稱"), "課表");
    await userEvent.selectOptions(screen.getByLabelText("來源"), "file");
    const file = new File(["BEGIN:VCALENDAR"], "a.ics", {
      type: "text/calendar",
    });
    await userEvent.upload(screen.getByLabelText("檔案"), file);
    await userEvent.click(screen.getByRole("button", { name: "匯入" }));
    expect(
      await screen.findByText("新增 2、更新 1、移除 0"),
    ).toBeInTheDocument();
    expect(addSourceAction).toHaveBeenCalledWith({
      label: "課表",
      role: "busy",
      fileText: "BEGIN:VCALENDAR",
    });
  });

  it("rejects a file over 5 MB before sending it", async () => {
    render(<CalendarSources sources={[]} tz={tz} />);
    await userEvent.type(screen.getByLabelText("名稱"), "課表");
    await userEvent.selectOptions(screen.getByLabelText("來源"), "file");
    await userEvent.upload(screen.getByLabelText("檔案"), oversizedFile());
    await userEvent.click(screen.getByRole("button", { name: "匯入" }));
    expect(
      await screen.findByText("檔案太大（上限 5 MB）"),
    ).toBeInTheDocument();
    expect(addSourceAction).not.toHaveBeenCalled();
    expect(screen.getByLabelText("名稱")).toHaveValue("課表");
  });

  it("rejects a re-upload over 5 MB before sending it", async () => {
    render(<CalendarSources sources={[fileSource]} tz={tz} />);
    await userEvent.upload(
      screen.getByLabelText("重新上傳 課表"),
      oversizedFile(),
    );
    expect(
      await screen.findByText("檔案太大（上限 5 MB）"),
    ).toBeInTheDocument();
    expect(reuploadSourceAction).not.toHaveBeenCalled();
  });

  it("keeps the input and shows the error when adding fails", async () => {
    vi.mocked(addSourceAction).mockResolvedValue({
      ok: false,
      error: "無法讀取這個網址",
    });
    render(<CalendarSources sources={[]} tz={tz} />);
    await userEvent.type(screen.getByLabelText("名稱"), "X");
    await userEvent.type(screen.getByLabelText("網址"), "https://e.com/a");
    await userEvent.click(screen.getByRole("button", { name: "匯入" }));
    expect(await screen.findByText("無法讀取這個網址")).toBeInTheDocument();
    expect(screen.getByLabelText("名稱")).toHaveValue("X");
  });

  it("refreshes a URL source and shows its summary", async () => {
    vi.mocked(refreshSourceAction).mockResolvedValue({
      ok: true,
      data: summary,
    });
    render(<CalendarSources sources={[urlSource]} tz={tz} />);
    await userEvent.click(screen.getByRole("button", { name: "立即更新" }));
    expect(refreshSourceAction).toHaveBeenCalledWith("s1");
    expect(
      await screen.findByText("新增 2、更新 1、移除 0"),
    ).toBeInTheDocument();
  });

  it("re-uploads a file source with the file text", async () => {
    vi.mocked(reuploadSourceAction).mockResolvedValue({
      ok: true,
      data: summary,
    });
    render(<CalendarSources sources={[fileSource]} tz={tz} />);
    await userEvent.upload(
      screen.getByLabelText("重新上傳 課表"),
      new File(["BEGIN:VCALENDAR"], "b.ics", { type: "text/calendar" }),
    );
    expect(reuploadSourceAction).toHaveBeenCalledWith({
      id: "s2",
      fileText: "BEGIN:VCALENDAR",
    });
    expect(
      await screen.findByText("新增 2、更新 1、移除 0"),
    ).toBeInTheDocument();
  });

  it("asks before removing and can cancel", async () => {
    vi.mocked(deleteSourceAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    render(<CalendarSources sources={[urlSource]} tz={tz} />);
    await userEvent.click(screen.getByRole("button", { name: "移除" }));
    expect(
      screen.getByText("確定移除「NTU COOL」？匯入的截止會保留。"),
    ).toBeInTheDocument();
    expect(deleteSourceAction).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByText(/確定移除/)).not.toBeInTheDocument();
    expect(deleteSourceAction).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "移除" }));
    await userEvent.click(screen.getByRole("button", { name: "移除" }));
    expect(deleteSourceAction).toHaveBeenCalledWith("s1");
  });

  it("shows the row error when a refresh fails and clears a stale summary", async () => {
    vi.mocked(refreshSourceAction)
      .mockResolvedValueOnce({ ok: true, data: summary })
      .mockResolvedValueOnce({ ok: false, error: "無法讀取這個網址" });
    render(<CalendarSources sources={[urlSource]} tz={tz} />);
    await userEvent.click(screen.getByRole("button", { name: "立即更新" }));
    expect(
      await screen.findByText("新增 2、更新 1、移除 0"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "立即更新" }));
    expect(await screen.findByText("無法讀取這個網址")).toBeInTheDocument();
    expect(
      screen.queryByText("新增 2、更新 1、移除 0"),
    ).not.toBeInTheDocument();
  });

  it("shows an error when the re-upload file cannot be read", async () => {
    render(<CalendarSources sources={[fileSource]} tz={tz} />);
    const file = new File(["x"], "b.ics", { type: "text/calendar" });
    vi.spyOn(file, "text").mockRejectedValue(new Error("read"));
    await userEvent.upload(screen.getByLabelText("重新上傳 課表"), file);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(reuploadSourceAction).not.toHaveBeenCalled();
  });

  it("asks a shorter question before removing a busy-time source", async () => {
    render(<CalendarSources sources={[fileSource]} tz={tz} />);
    await userEvent.click(screen.getByRole("button", { name: "移除" }));
    expect(
      screen.getByRole("group", { name: "確定移除「課表」？" }),
    ).toBeInTheDocument();
  });

  it("moves focus to cancel when confirming a removal", async () => {
    render(<CalendarSources sources={[urlSource]} tz={tz} />);
    await userEvent.click(screen.getByRole("button", { name: "移除" }));
    expect(screen.getByRole("button", { name: "取消" })).toHaveFocus();
    expect(
      screen.getByRole("group", {
        name: "確定移除「NTU COOL」？匯入的截止會保留。",
      }),
    ).toBeInTheDocument();
  });
});
