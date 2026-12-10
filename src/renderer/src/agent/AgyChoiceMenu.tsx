import { useId, useRef } from "react";
import type { AgyOption } from "../../../shared/agent";

/**
 * One of Antigravity's options beside the chat, as agy's own app shows its choices: a button
 * with the current pick that opens, above it, a list of every choice with what it does and a
 * check by the current one. The list is a popover: the browser closes it on Esc or a click
 * elsewhere.
 */
export function AgyChoiceMenu({
  label,
  option,
  disabled,
  onPick,
}: {
  label: string;
  option: AgyOption;
  disabled: boolean;
  onPick: (value: string) => void;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const anchor = `--agy-${option.category}`;
  const current = option.options.find((o) => o.value === option.value);

  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        popoverTarget={id}
        disabled={disabled}
        style={{ anchorName: anchor }}
        className="flex h-8 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[13px] text-ink-soft hover:text-ink disabled:opacity-50 disabled:hover:text-ink-soft"
      >
        <span className="max-w-40 truncate">
          {current?.name ?? option.value}
        </span>
        <span aria-hidden className="text-ink-faint">
          ▾
        </span>
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label={label}
        style={{ positionAnchor: anchor }}
        className="[top:auto] [right:auto] [bottom:anchor(top)] [left:anchor(left)] m-0 mb-1 max-h-96 w-72 flex-col overflow-y-auto rounded-lg border border-line bg-surface p-1 text-ink shadow-[0_12px_40px_-12px_rgb(31_43_46/0.35)] [position-try-fallbacks:flip-inline] open:flex"
      >
        <p className="px-2.5 pt-1.5 pb-1 text-[12px] text-ink-soft">{label}</p>
        {option.options.map((o) => {
          const checked = o.value === option.value;
          return (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={checked}
              onClick={() => {
                menu.current?.hidePopover();
                if (!checked) onPick(o.value);
              }}
              className="flex items-start gap-2 rounded-md px-2.5 py-2 text-left hover:bg-ink/6"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[14px]">{o.name}</span>
                {o.description && (
                  <span className="mt-0.5 block text-[12px] text-ink-soft">
                    {o.description}
                  </span>
                )}
              </span>
              <span aria-hidden className="w-4 pt-0.5 text-[13px]">
                {checked ? "✓" : ""}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
