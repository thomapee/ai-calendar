import { nextColor } from "../../shared/palette";
import {
  categoryInputSchema,
  categoryPatchSchema,
  idSchema,
} from "../../shared/schema";
import type { Category, Data } from "../../shared/types";
import type { Changes } from "../store";
import { ActionError, parse } from "./errors";

function checkName(
  data: Readonly<Data>,
  name: string,
  selfId: string | null,
): void {
  if (!name) throw new ActionError("請輸入類別名稱");
  if (data.categories.some((c) => c.name === name && c.id !== selfId))
    throw new ActionError("已有同名類別");
}

function find(data: Readonly<Data>, id: string): Category {
  const c = data.categories.find((x) => x.id === id);
  if (!c) throw new ActionError("找不到這個類別");
  return c;
}

export async function addCategory(
  store: Changes,
  input: { name: string },
): Promise<string> {
  const value = parse(categoryInputSchema, input);
  const name = value.name.trim();
  return store.change(`新增類別：${name}`, (d) => {
    checkName(d, name, null);
    const category = {
      id: crypto.randomUUID(),
      name,
      color: nextColor(d.categories.map((c) => c.color)),
    };
    d.categories.push(category);
    return category.id;
  });
}

export async function updateCategory(
  store: Changes,
  id: string,
  patch: Partial<{ name: string }>,
): Promise<void> {
  parse(idSchema, id);
  const value = parse(categoryPatchSchema, patch);
  await store.change(
    (name: string) => `修改類別：${name}`,
    (d) => {
      const category = find(d, id);
      const name = value.name === undefined ? category.name : value.name.trim();
      checkName(d, name, id);
      category.name = name;
      return name;
    },
  );
}

/** Removes a 類別; its 行程 stay, as 未分類. */
export async function deleteCategory(
  store: Changes,
  id: string,
): Promise<void> {
  parse(idSchema, id);
  await store.change(
    (name: string) => `刪除類別：${name}`,
    (d) => {
      const category = find(d, id);
      d.categories = d.categories.filter((c) => c.id !== id);
      for (const e of d.events) if (e.categoryId === id) e.categoryId = null;
      return category.name;
    },
  );
}
