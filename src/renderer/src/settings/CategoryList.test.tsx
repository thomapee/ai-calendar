import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Category } from "../../../shared/types";
import { CategoryList } from "./CategoryList";

const categories: Category[] = ["課程", "社團", "打工", "讀書", "其他"].map(
  (name, i) => ({ id: `c${i}`, name, color: "#4f7cff" }),
);

function setup() {
  const ok = { ok: true as const, value: undefined };
  const onAdd = vi.fn().mockResolvedValue({ ok: true, value: "new" });
  const onUpdate = vi.fn().mockResolvedValue(ok);
  const onDelete = vi.fn().mockResolvedValue(ok);
  render(
    <CategoryList
      categories={categories}
      onAdd={onAdd}
      onUpdate={onUpdate}
      onDelete={onDelete}
    />,
  );
  return { onAdd, onUpdate, onDelete };
}

test("lists the five default 類別 and renames one on blur", async () => {
  const { onUpdate } = setup();
  const names = screen.getAllByLabelText<HTMLInputElement>("類別名稱");
  expect(names.map((n) => n.value)).toEqual([
    "課程",
    "社團",
    "打工",
    "讀書",
    "其他",
  ]);
  await userEvent.clear(names[1]!);
  await userEvent.type(names[1]!, "熱音社");
  await userEvent.tab();
  expect(onUpdate).toHaveBeenCalledWith("c1", { name: "熱音社" });
});

test("adds a 類別", async () => {
  const { onAdd } = setup();
  await userEvent.type(screen.getByLabelText("新類別名稱"), "家教");
  await userEvent.click(screen.getByRole("button", { name: "新增類別" }));
  expect(onAdd).toHaveBeenCalledWith({ name: "家教" });
  expect(screen.queryByLabelText("類別顏色")).toBeNull();
});

test("刪除 says its 行程 become 未分類 and deletes", async () => {
  const { onDelete } = setup();
  expect(
    screen.getByText("刪除類別後，它的行程會改為未分類。"),
  ).toBeInTheDocument();
  await userEvent.click(screen.getAllByRole("button", { name: "刪除" })[2]!);
  expect(onDelete).toHaveBeenCalledWith("c2");
});

test("an error from the api is shown", async () => {
  const onAdd = vi.fn().mockResolvedValue({ ok: false, error: "已有同名類別" });
  render(
    <CategoryList
      categories={categories}
      onAdd={onAdd}
      onUpdate={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
  await userEvent.type(screen.getByLabelText("新類別名稱"), "打工");
  await userEvent.click(screen.getByRole("button", { name: "新增類別" }));
  expect(await screen.findByText("已有同名類別")).toBeInTheDocument();
});

test("each 類別 shows its colour as a swatch, not an input", () => {
  setup();
  const swatches = screen.getAllByTestId("category-color");
  expect(swatches).toHaveLength(5);
  expect(swatches[0]).toHaveStyle({ backgroundColor: "#4f7cff" });
  expect(document.querySelector('input[type="color"]')).toBeNull();
});
