import { useState } from "react";
import type { Result } from "../../../shared/api";
import type { Category } from "../../../shared/types";
import { Button, inputClass, useDraft, useInlineError } from "../ui";

type Props = {
  categories: Category[];
  onAdd: (input: { name: string }) => Promise<Result<unknown>>;
  onUpdate: (
    id: string,
    patch: Partial<{ name: string }>,
  ) => Promise<Result<unknown>>;
  onDelete: (id: string) => Promise<Result<unknown>>;
};

function Row({
  category,
  onUpdate,
  onDelete,
  run,
}: {
  category: Category;
  onUpdate: Props["onUpdate"];
  onDelete: Props["onDelete"];
  /** Shows the call's error under the list; resolves to whether it worked. */
  run: (call: Promise<Result<unknown>>) => Promise<boolean>;
}) {
  const name = useDraft(category.name);
  return (
    <li className="flex items-center gap-2">
      <span
        data-testid="category-color"
        className="size-3 shrink-0 rounded-full"
        style={{ backgroundColor: category.color }}
      />
      <input
        aria-label="類別名稱"
        className={inputClass}
        value={name.value}
        onChange={(e) => name.set(e.target.value)}
        onBlur={() =>
          void name.commit((next) => run(onUpdate(category.id, { name: next })))
        }
      />
      <Button variant="danger" onClick={() => void run(onDelete(category.id))}>
        刪除
      </Button>
    </li>
  );
}

export function CategoryList({ categories, onAdd, onUpdate, onDelete }: Props) {
  const [name, setName] = useState("");
  const { error, run } = useInlineError();

  return (
    <div>
      <ul className="flex flex-col gap-2">
        {categories.map((c) => (
          <Row
            key={c.id}
            category={c}
            onUpdate={onUpdate}
            onDelete={onDelete}
            run={run}
          />
        ))}
      </ul>
      <form
        className="mt-3 flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(onAdd({ name })).then((ok) => ok && setName(""));
        }}
      >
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
