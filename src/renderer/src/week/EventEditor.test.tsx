import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Category, EventInput } from "../../../shared/types";
import { EventEditor } from "./EventEditor";

const categories: Category[] = [{ id: "c1", name: "打工", color: "#ff8a3d" }];
const initial: EventInput = {
  title: "統計學",
  categoryId: null,
  notes: "",
  date: "2026-11-17",
  start: "10:00",
  end: "12:00",
  repeat: { until: null },
};

function setup(over: Partial<Parameters<typeof EventEditor>[0]> = {}) {
  const onSave = vi.fn().mockResolvedValue({ ok: true, value: undefined });
  const onDelete = vi.fn().mockResolvedValue({ ok: true, value: undefined });
  const onClose = vi.fn();
  render(
    <EventEditor
      categories={categories}
      initial={initial}
      existing={{ occurrenceDate: "2026-11-17", repeating: true }}
      onSave={onSave}
      onDelete={onDelete}
      onClose={onClose}
      {...over}
    />,
  );
  return { onSave, onDelete, onClose };
}

test("EventEditor on a repeating 行程 asks 只改這次 or 全部 before saving", async () => {
  const { onSave, onClose } = setup();
  const title = screen.getByLabelText("標題");
  await userEvent.clear(title);
  await userEvent.type(title, "統計學（調課）");
  await userEvent.click(screen.getByRole("button", { name: "儲存" }));
  expect(onSave).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "只改這次" }));
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ title: "統計學（調課）", start: "10:00" }),
    { mode: "single", occurrenceDate: "2026-11-17" },
  );
  expect(onClose).toHaveBeenCalled();
});

test("EventEditor shows the api error under the form and stays open", async () => {
  const { onClose } = setup({
    existing: null,
    onSave: vi
      .fn()
      .mockResolvedValue({ ok: false, error: "結束時間要晚於開始時間" }),
  });
  await userEvent.click(screen.getByRole("button", { name: "儲存" }));
  expect(await screen.findByText("結束時間要晚於開始時間")).toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
});

test("a new 行程 saves with scope all, with the chosen 類別 and repeat", async () => {
  const { onSave } = setup({
    existing: null,
    initial: { ...initial, repeat: null },
  });
  await userEvent.selectOptions(screen.getByLabelText("類別"), "c1");
  await userEvent.click(screen.getByLabelText("每週重複"));
  await userEvent.click(screen.getByRole("button", { name: "儲存" }));
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ categoryId: "c1", repeat: { until: null } }),
    { mode: "all" },
  );
});

test("deleting a repeating 行程 offers 只刪這次 and 全部", async () => {
  const { onDelete } = setup();
  await userEvent.click(screen.getByRole("button", { name: "刪除" }));
  await userEvent.click(screen.getByRole("button", { name: "全部" }));
  expect(onDelete).toHaveBeenCalledWith({ mode: "all" });
});

test("交給 AI hands the range and the typed title over and closes", async () => {
  const onAskAi = vi.fn();
  const { onClose } = setup({
    existing: null,
    initial: { ...initial, title: "", repeat: null },
    onAskAi,
  });
  await userEvent.type(screen.getByLabelText("標題"), "打工");
  await userEvent.click(screen.getByRole("button", { name: "交給 AI" }));
  expect(onAskAi).toHaveBeenCalledWith(
    { date: "2026-11-17", start: "10:00", end: "12:00" },
    "打工",
  );
  expect(onClose).toHaveBeenCalled();
});

test("交給 AI is only offered for a new 行程", () => {
  setup({ onAskAi: vi.fn() });
  expect(screen.queryByRole("button", { name: "交給 AI" })).toBeNull();
});

test("submitting twice while the first save is pending saves once", () => {
  const onSave = vi.fn(() => new Promise<never>(() => {}));
  setup({ onSave, existing: null });
  const form = screen.getByRole("button", { name: "儲存" }).closest("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(onSave).toHaveBeenCalledTimes(1);
});

test("Esc while asking 只改這次 or 全部 backs out of the question; mid-save it waits", async () => {
  const onSave = vi.fn(() => new Promise<never>(() => {}));
  const { onClose } = setup({ onSave });
  const cancel = () =>
    fireEvent(
      screen.getByRole("dialog"),
      new Event("cancel", { cancelable: true }),
    );
  await userEvent.click(screen.getByRole("button", { name: "儲存" }));
  cancel();
  expect(screen.queryByRole("button", { name: "只改這次" })).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "儲存" }));
  await userEvent.click(screen.getByRole("button", { name: "全部" }));
  cancel();
  expect(onClose).not.toHaveBeenCalled();
  cancel();
  expect(onClose).not.toHaveBeenCalled();
});
