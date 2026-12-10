import { useId, useRef, type ComponentType } from "react";
import type { AgyOption } from "../../../shared/agent";
import { CheckIcon, ChevronDownIcon } from "../ui";

type IconType = ComponentType<{ size?: number; className?: string }>;

/** The look of every control in the row beside the chat: plain, small, and the same height. */
export const PICKER_BUTTON =
  "flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] text-ink-soft hover:bg-ink/6 hover:text-ink disabled:opacity-50 disabled:hover:bg-transparent";

/**
 * One of Antigravity's options beside the chat, laid out as agy's own app shows its choices: a
 * plain button with the current pick that opens, above it, a titled list of every choice with
 * its icon, what it does, and a check by the current one. The list is a popover: the browser
 * closes it on Esc or a click elsewhere.
 */
export function AgyChoiceMenu({
  label,
  option,
  disabled,
  onPick,
  icons = {},
  className = "",
}: {
  label: string;
  option: AgyOption;
  disabled: boolean;
  onPick: (value: string) => void;
  /** An icon for each choice, by its value. */
  icons?: Record<string, IconType>;
  /** For the button, such as its place in the row. */
  className?: string;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const anchor = `--agy-${option.category}`;
  const current = option.options.find((o) => o.value === option.value);
  const CurrentIcon = icons[option.value];

  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        popoverTarget={id}
        disabled={disabled}
        style={{ anchorName: anchor }}
        className={`${PICKER_BUTTON} ${className}`}
      >
        {CurrentIcon && <CurrentIcon size={13} className="shrink-0" />}
        <span className="max-w-28 truncate">
          {current?.name ?? option.value}
        </span>
        <ChevronDownIcon size={12} className="shrink-0 text-ink-faint" />
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label={label}
        style={{ positionAnchor: anchor }}
        className="[top:auto] [right:auto] [bottom:anchor(top)] [left:anchor(left)] m-0 mb-1 max-h-80 w-56 flex-col overflow-y-auto rounded-lg border border-line bg-surface p-1 text-ink shadow-[0_12px_40px_-12px_rgb(31_43_46/0.35)] [position-try-fallbacks:flip-inline] open:flex"
      >
        <p className="px-2 pt-1 pb-0.5 text-[11px] text-ink-soft">{label}</p>
        {option.options.map((o) => {
          const checked = o.value === option.value;
          const OptionIcon = icons[o.value];
          return (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={checked}
              disabled={disabled}
              onClick={() => {
                menu.current?.hidePopover();
                if (!checked) onPick(o.value);
              }}
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-ink/5"
            >
              {OptionIcon && (
                <OptionIcon size={14} className="mt-0.5 shrink-0 self-start" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block text-[13px]">{o.name}</span>
                {o.description && (
                  <span className="block text-[11.5px] leading-snug text-ink-soft">
                    {o.description}
                  </span>
                )}
              </span>
              <CheckIcon
                size={14}
                className={`shrink-0 ${checked ? "" : "invisible"}`}
              />
            </button>
          );
        })}
      </div>
    </>
  );
}
