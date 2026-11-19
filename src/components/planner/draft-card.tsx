"use client";

import { useState, type FormEvent } from "react";
import {
  confirmItemDraftAction,
  discardDraftAction,
  removeDraftCardAction,
} from "@/app/actions/capture";
import {
  buttonClass,
  ErrorText,
  inputClass,
  useAction,
} from "@/components/use-action";
import { DUE_INVALID } from "@/lib/messages";
import { localToUtcMs, utcMsToLocal } from "@/lib/time";
import type { DraftItemCard } from "@/server/ai/capture-drafts";
import { DEFAULT_DUE_TIME, KIND_LABELS } from "./item-fields";

export type ItemDraftData = {
  id: string;
  hasSource: boolean;
  /** The agent drafted this card (AI 代理); there is no 原文 to show. */
  fromAgent?: boolean;
  /** The source text; null for an image source, which loads only when 原文 opens. */
  sourceText: string | null;
  items: DraftItemCard[];
};

type Course = { id: string; name: string };
type Kind = DraftItemCard["kind"];

type Edit = {
  kind: Kind;
  title: string;
  courseId: string;
  dueDate: string;
  dueTime: string;
  notes: string;
  skip: boolean;
  error: string | null;
};

const TITLE_INVALID = "標題需為 1–120 個字";
const SKIP_DATE_MISSING = "請填寫停課日期";

const canSkip = (card: DraftItemCard) =>
  card.cancelsClass && card.skipSessionId !== null;

function initialEdit(card: DraftItemCard, tz: string): Edit {
  const due = card.due === null ? null : utcMsToLocal(Date.parse(card.due), tz);
  return {
    kind: card.kind,
    title: card.title,
    courseId: card.courseId ?? "",
    dueDate: due?.date ?? "",
    dueTime: due?.time ?? DEFAULT_DUE_TIME,
    notes: card.notes ?? "",
    skip: canSkip(card),
    error: null,
  };
}

/** The edited due as a UTC instant; the original string while the student has not touched it. */
function dueOf(
  card: DraftItemCard,
  edit: Edit,
  tz: string,
): { ok: true; iso: string | null } | { ok: false } {
  if (!edit.dueDate) return { ok: true, iso: null };
  const original = initialEdit(card, tz);
  if (
    card.due !== null &&
    edit.dueDate === original.dueDate &&
    edit.dueTime === original.dueTime
  ) {
    return { ok: true, iso: card.due };
  }
  const ms = localToUtcMs(edit.dueDate, edit.dueTime || DEFAULT_DUE_TIME, tz);
  return Number.isNaN(ms)
    ? { ok: false }
    : { ok: true, iso: new Date(ms).toISOString() };
}

type ConfirmItem = {
  kind: Kind;
  title: string;
  courseId?: string;
  due?: string;
  notes?: string;
  estimateMinutes?: number;
  skipSessionId?: string;
  skipDate?: string;
};

function toConfirmItem(
  card: DraftItemCard,
  edit: Edit,
  tz: string,
): { ok: true; item: ConfirmItem } | { ok: false; error: string } {
  const title = edit.title.trim();
  if (title.length < 1 || title.length > 120) {
    return { ok: false, error: TITLE_INVALID };
  }
  const due = dueOf(card, edit, tz);
  if (!due.ok) return { ok: false, error: DUE_INVALID };
  const item: ConfirmItem = { kind: edit.kind, title };
  if (edit.courseId) item.courseId = edit.courseId;
  if (due.iso) item.due = due.iso;
  if (edit.notes.trim()) item.notes = edit.notes.trim();
  if (card.estimateMinutes) item.estimateMinutes = card.estimateMinutes;
  if (canSkip(card) && edit.skip) {
    if (!edit.dueDate) return { ok: false, error: SKIP_DATE_MISSING };
    item.skipSessionId = card.skipSessionId ?? undefined;
    item.skipDate = edit.dueDate;
  }
  return { ok: true, item };
}

function Badge({ children }: { children: string }) {
  return (
    <span className="rounded bg-amber-100 px-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
      {children}
    </span>
  );
}

function CardFields({
  card,
  edit,
  courses,
  tz,
  now,
  disabled,
  onChange,
  onRemove,
}: {
  card: DraftItemCard;
  edit: Edit;
  courses: Course[];
  tz: string;
  now: number;
  disabled: boolean;
  onChange: (patch: Partial<Edit>) => void;
  onRemove: () => void;
}) {
  const due = dueOf(card, edit, tz);
  const expired = due.ok && due.iso !== null && Date.parse(due.iso) < now;
  return (
    <li className="flex flex-col gap-2 rounded border border-zinc-300 p-3 dark:border-zinc-700">
      <div className="flex flex-wrap items-center gap-2">
        {card.needsConfirm && <Badge>請確認日期</Badge>}
        {expired && <Badge>已過截止</Badge>}
        {card.duplicate && (
          <Badge>{`可能重複：「${card.duplicate.title}」`}</Badge>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          類型
          <select
            value={edit.kind}
            onChange={(e) => onChange({ kind: e.target.value as Kind })}
            className={`${inputClass} ml-1`}
          >
            {Object.entries(KIND_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-1 items-center gap-1 text-sm">
          標題
          <input
            value={edit.title}
            maxLength={120}
            onChange={(e) => onChange({ title: e.target.value })}
            className={`${inputClass} min-w-0 flex-1`}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          課程
          <select
            value={edit.courseId}
            onChange={(e) => onChange({ courseId: e.target.value })}
            className={`${inputClass} ml-1`}
          >
            <option value="">（不指定）</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div role="group" aria-label="截止" className="text-sm">
          <span aria-hidden="true">截止</span>
          <input
            aria-label="日期"
            type="date"
            value={edit.dueDate}
            onChange={(e) => onChange({ dueDate: e.target.value })}
            className={`${inputClass} ml-1`}
          />
          <input
            aria-label="時間"
            type="time"
            value={edit.dueTime}
            onChange={(e) => onChange({ dueTime: e.target.value })}
            className={`${inputClass} ml-1`}
          />
        </div>
      </div>
      <label className="text-sm">
        備註
        <textarea
          value={edit.notes}
          maxLength={2000}
          onChange={(e) => onChange({ notes: e.target.value })}
          className={`${inputClass} mt-1 block w-full`}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        {canSkip(card) && (
          <label className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={edit.skip}
              onChange={(e) => onChange({ skip: e.target.checked })}
            />
            標記停課
          </label>
        )}
        <button
          type="button"
          className={buttonClass}
          aria-label={`移除「${edit.title.trim() || card.title}」`}
          disabled={disabled}
          onClick={onRemove}
        >
          移除
        </button>
      </div>
      <ErrorText error={edit.error} />
    </li>
  );
}

function Source({ draft }: { draft: ItemDraftData }) {
  const [opened, setOpened] = useState(false);
  if (draft.fromAgent) return <p className="text-sm">來源：AI 代理</p>;
  if (!draft.hasSource) return null;
  return (
    <details
      className="text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open) setOpened(true);
      }}
    >
      <summary className="cursor-pointer">原文</summary>
      {draft.sourceText !== null ? (
        <p className="mt-1 break-words whitespace-pre-wrap">
          {draft.sourceText}
        </p>
      ) : (
        opened && (
          // eslint-disable-next-line @next/next/no-img-element -- a private, per-draft route
          <img
            src={`/api/drafts/${draft.id}/source`}
            alt="原文截圖"
            className="mt-1 max-h-64 max-w-full rounded border border-zinc-300 dark:border-zinc-700"
          />
        )
      )}
    </details>
  );
}

/** One pending item draft: editable cards, confirm and discard. */
export function ItemDraft({
  draft,
  courses,
  tz,
  now,
}: {
  draft: ItemDraftData;
  courses: Course[];
  tz: string;
  now: number;
}) {
  // Edits live here, not in the props, so they survive the refresh that follows a removal.
  const [cards, setCards] = useState(() =>
    draft.items.map((card) => ({ card, edit: initialEdit(card, tz) })),
  );
  const { error, pending, run } = useAction();

  function patch(index: number, change: Partial<Edit>) {
    setCards((all) =>
      all.map((c, i) =>
        i === index ? { ...c, edit: { ...c.edit, ...change, error: null } } : c,
      ),
    );
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const built = cards.map((c) => toConfirmItem(c.card, c.edit, tz));
    if (built.some((b) => !b.ok)) {
      setCards((all) =>
        all.map((c, i) => {
          const b = built[i];
          return {
            ...c,
            edit: { ...c.edit, error: b?.ok === false ? b.error : null },
          };
        }),
      );
      return;
    }
    run(() =>
      confirmItemDraftAction({
        draftId: draft.id,
        items: built.flatMap((b) => (b.ok ? [b.item] : [])),
      }),
    );
  }

  return (
    <form
      method="post"
      onSubmit={onSubmit}
      className="flex flex-col gap-3 rounded border border-zinc-300 p-3 dark:border-zinc-700"
    >
      <ul className="flex flex-col gap-3">
        {cards.map(({ card, edit }, index) => (
          <CardFields
            key={index}
            card={card}
            edit={edit}
            courses={courses}
            tz={tz}
            now={now}
            disabled={pending}
            onChange={(change) => patch(index, change)}
            onRemove={() =>
              run(
                () => removeDraftCardAction(draft.id, index),
                () => setCards((all) => all.filter((_, i) => i !== index)),
              )
            }
          />
        ))}
      </ul>
      <Source draft={draft} />
      <ErrorText error={error} />
      <div className="flex gap-2">
        <button type="submit" className={buttonClass} disabled={pending}>
          加入待安排
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={pending}
          onClick={() => run(() => discardDraftAction(draft.id))}
        >
          捨棄
        </button>
      </div>
    </form>
  );
}
