import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createItemAction } from "@/app/actions/items";
import { ItemForm } from "./item-form";

vi.mock("@/app/actions/items");

/** One input of the 截止 field group. */
const due = (part: "日期" | "時間") =>
  within(screen.getByRole("group", { name: "截止" })).getByLabelText(part);

describe("ItemForm", () => {
  beforeEach(() => {
    vi.mocked(createItemAction).mockReset();
    vi.mocked(createItemAction).mockResolvedValue({ ok: true, data: "id" });
  });

  it("converts the due date with the given zone", async () => {
    const user = userEvent.setup();
    render(<ItemForm courses={[]} tz="Asia/Taipei" />);
    await user.type(screen.getByLabelText("標題"), "報告");
    await user.type(due("日期"), "2026-11-20");
    await user.click(screen.getByRole("button", { name: "新增" }));
    expect(createItemAction).toHaveBeenCalledWith(
      expect.objectContaining({ due: "2026-11-20T15:59:00.000Z" }),
    );
  });

  it("shows an error and does not submit when the deadline cannot be parsed", async () => {
    const user = userEvent.setup();
    render(<ItemForm courses={[]} tz="Not/AZone" />);
    await user.type(screen.getByLabelText("標題"), "報告");
    await user.type(due("日期"), "2026-11-20");
    await user.click(screen.getByRole("button", { name: "新增" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "截止格式不正確",
    );
    expect(createItemAction).not.toHaveBeenCalled();
  });
});
