import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { updateItemAction } from "@/app/actions/items";
import type { InboxItem } from "@/server/planner/items";
import { ItemEdit } from "./item-edit";

vi.mock("@/app/actions/items");

/** One input of the 截止 field group. */
const due = (part: "日期" | "時間") =>
  within(screen.getByRole("group", { name: "截止" })).getByLabelText(part);

const TZ = "Asia/Taipei";
const COURSES = [{ id: "c1", name: "統計學" }];

function item(over: Partial<InboxItem> = {}): InboxItem {
  return {
    id: "i1",
    kind: "assignment",
    title: "作業一",
    courseId: "c1",
    due: "2026-11-20T15:59:00.000Z",
    notes: "要附程式碼",
    estimateMinutes: 90,
    status: "open",
    origin: "manual",
    createdAt: "2026-11-01T00:00:00.000Z",
    sourceId: null,
    eventKey: null,
    editedFields: "[]",
    sourceRemoved: false,
    courseName: "統計學",
    courseColor: "#336699",
    steps: [],
    ...over,
  };
}

function setup(over: Partial<InboxItem> = {}) {
  const onClose = vi.fn();
  render(
    <ItemEdit item={item(over)} courses={COURSES} tz={TZ} onClose={onClose} />,
  );
  return onClose;
}

describe("ItemEdit", () => {
  beforeEach(() => {
    vi.mocked(updateItemAction).mockResolvedValue({ ok: true, data: {} });
  });

  it("starts from the stored values", () => {
    setup();
    expect(screen.getByLabelText("標題")).toHaveValue("作業一");
    expect(screen.getByLabelText("課程")).toHaveValue("c1");
    expect(
      screen.getByRole("option", { name: "（不指定）" }),
    ).toBeInTheDocument();
    expect(due("日期")).toHaveValue("2026-11-20");
    expect(due("時間")).toHaveValue("23:59");
    expect(screen.getByLabelText("預估分鐘")).toHaveValue(90);
    expect(screen.getByLabelText("備註")).toHaveValue("要附程式碼");
  });

  it("saves edited fields with the due as an offset-free instant and closes", async () => {
    const onClose = setup();
    const title = screen.getByLabelText("標題");
    await userEvent.clear(title);
    await userEvent.type(title, "作業二");
    await userEvent.click(screen.getByRole("button", { name: "儲存" }));
    expect(updateItemAction).toHaveBeenCalledWith("i1", { title: "作業二" });
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("sends only notes when only notes changed, keeping an imported due", async () => {
    setup({ due: "2026-11-20T15:59:59.000Z", origin: "ics" });
    const notes = screen.getByLabelText("備註");
    await userEvent.clear(notes);
    await userEvent.type(notes, "先讀第三章");
    await userEvent.click(screen.getByRole("button", { name: "儲存" }));
    expect(updateItemAction).toHaveBeenCalledWith("i1", {
      notes: "先讀第三章",
    });
  });

  it("sends the due as an instant when the date or time changed", async () => {
    setup();
    const time = due("時間");
    await userEvent.clear(time);
    await userEvent.type(time, "12:00");
    await userEvent.click(screen.getByRole("button", { name: "儲存" }));
    expect(updateItemAction).toHaveBeenCalledWith("i1", {
      due: "2026-11-20T04:00:00.000Z",
    });
  });

  it("closes without saving when nothing changed", async () => {
    const onClose = setup();
    await userEvent.click(screen.getByRole("button", { name: "儲存" }));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(updateItemAction).not.toHaveBeenCalled();
  });

  it("clears due, course, estimate and notes", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "清除" }));
    await userEvent.selectOptions(screen.getByLabelText("課程"), "");
    await userEvent.clear(screen.getByLabelText("預估分鐘"));
    await userEvent.clear(screen.getByLabelText("備註"));
    await userEvent.click(screen.getByRole("button", { name: "儲存" }));
    expect(updateItemAction).toHaveBeenCalledWith("i1", {
      courseId: null,
      due: null,
      estimateMinutes: null,
      notes: null,
    });
  });

  it("shows the error and stays open and keeps input", async () => {
    vi.mocked(updateItemAction).mockResolvedValue({
      ok: false,
      error: "標題需為 1–120 個字",
    });
    const onClose = setup();
    await userEvent.type(screen.getByLabelText("標題"), "！");
    await userEvent.click(screen.getByRole("button", { name: "儲存" }));
    expect(await screen.findByText("標題需為 1–120 個字")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("標題")).toHaveValue("作業一！");
  });

  it("shows the warning and stays open", async () => {
    vi.mocked(updateItemAction).mockResolvedValue({
      ok: true,
      data: { warning: "有 2 個已排時段在新的截止之後" },
    });
    const onClose = setup();
    await userEvent.clear(due("日期"));
    await userEvent.type(due("日期"), "2026-11-18");
    await userEvent.click(screen.getByRole("button", { name: "儲存" }));
    expect(
      await screen.findByText("有 2 個已排時段在新的截止之後"),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("cancels without saving", async () => {
    const onClose = setup();
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onClose).toHaveBeenCalled();
    expect(updateItemAction).not.toHaveBeenCalled();
  });
});
