import { useState } from "react";
import type { Result } from "../../../shared/api";
import type { Category } from "../../../shared/types";
import { Button } from "../ui/Button";
import { inputClass } from "../ui/Field";

const PALETTE = [
  "#4f7cff",
  "#a259ff",
  "#ff8a3d",
  "#1fb889",
  "#e5484d",
  "#d6a01d",
  "#8a94a6",
];

type Props = {
  categories: Category[];
  onAdd: (input: { name: string; color: string }) => Promise<Result<unknown>>;
  onUpdate: (
    id: string,
    patch: Partial<{ name: string; color: string }>,
  ) => Promise<Result<unknown>>;
  onDelete: (id: string) => Promise<Result<unknown>>;
};

function Row({
  category,
  onUpdate,
  onDelete,
  onError,
}: {
  category: Category;
  onUpdate: Props["onUpdate"];
  onDelete: Props["onDelete"];
  onError: (r: Result<unknown>) => void;
}) {
  const [name, setName] = useState(category.name);
  return (
    <li className="flex items-center gap-2">
      <input
        type="color"
        aria-label="類別顏色"
        className="size-8 shrink-0 cursor-pointer rounded-md border border-line-strong bg-surface p-1"
        value={category.color}
        onChange={(e) =>
          void onUpdate(category.id, { color: e.target.value }).then(onError)
        }
      />
      <input
        aria-label="類別名稱"
        className={inputClass}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => {
          if (name === category.name) return;
          void onUpdate(category.id, { name }).then((r) => {
            if (!r.ok) setName(category.name);
            onError(r);
          });
        }}
      />
      <Button
        variant="danger"
        onClick={() => void onDelete(category.id).then(onError)}
      >
        刪除
      </Button>
    </li>
  );
}

export function CategoryList({ categories, onAdd, onUpdate, onDelete }: Props) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const report = (r: Result<unknown>) => setError(r.ok ? null : r.error);
  const nextColor = PALETTE[categories.length % PALETTE.length]!;

  return (
    <div>
      <ul className="flex flex-col gap-2">
        {categories.map((c) => (
          <Row
            key={`${c.id}-${c.name}`}
            category={c}
            onUpdate={onUpdate}
            onDelete={onDelete}
            onError={report}
          />
        ))}
      </ul>
      <form
        className="mt-3 flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void onAdd({ name, color: nextColor }).then((r) => {
            report(r);
            if (r.ok) setName("");
          });
        }}
      >
        <span className="size-8 shrink-0 rounded-md border border-line-strong p-1">
          <span
            className="block size-full rounded-sm"
            style={{ background: nextColor }}
          />
        </span>
        <input
          aria-label="新類別名稱"
          placeholder="例如：家教"
          className={inputClass}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit">新增類別</Button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-danger">
          {error}
        </p>
      )}
      <p className="mt-3 text-[12px] text-ink-soft">
        刪除類別後，它的行程會改為未分類。
      </p>
    </div>
  );
}
