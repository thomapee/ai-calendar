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
  input: { name: string; color: string },
): Promise<string> {
  const value = parse(categoryInputSchema, input);
  const category = {
    id: crypto.randomUUID(),
    name: value.name.trim(),
    color: value.color,
  };
  checkName(store.data, category.name, null);
  await store.change(`新增類別：${category.name}`, (d) => {
    d.categories.push(category);
  });
  return category.id;
}

export async function updateCategory(
  store: Changes,
  id: string,
  patch: Partial<{ name: string; color: string }>,
): Promise<void> {
  parse(idSchema, id);
  const value = parse(categoryPatchSchema, patch);
  const current = find(store.data, id);
  const next = {
    ...current,
    ...value,
    name: value.name === undefined ? current.name : value.name.trim(),
  };
  checkName(store.data, next.name, id);
  await store.change(`修改類別：${next.name}`, (d) => {
    d.categories = d.categories.map((c) => (c.id === id ? next : c));
  });
}

/** Removes a 類別; its 行程 stay, as 未分類. */
export async function deleteCategory(
  store: Changes,
  id: string,
): Promise<void> {
  parse(idSchema, id);
  const current = find(store.data, id);
  await store.change(`刪除類別：${current.name}`, (d) => {
    d.categories = d.categories.filter((c) => c.id !== id);
    for (const e of d.events) if (e.categoryId === id) e.categoryId = null;
  });
}
