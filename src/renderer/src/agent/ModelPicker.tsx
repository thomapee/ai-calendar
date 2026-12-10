import {
  MODEL_NAMES,
  THINKING_NAMES,
  type AgyOption,
} from "../../../shared/agent";
import type { AiSettings, ThinkingLevel } from "../../../shared/types";
import type { ReactNode, SelectHTMLAttributes } from "react";
import { ChevronDownIcon, LockIcon, ShieldAlertIcon } from "../ui";
import { AgyChoiceMenu, PICKER_BUTTON } from "./AgyChoiceMenu";

/** A select that looks like the menus beside it: plain, with the same ⌄. */
function PlainSelect({
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <span className="relative flex">
      <select
        {...props}
        className={`${PICKER_BUTTON} appearance-none bg-transparent pr-5 outline-none focus-visible:bg-ink/6`}
      >
        {children}
      </select>
      <ChevronDownIcon
        size={12}
        className="pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 text-ink-faint"
      />
    </span>
  );
}

/** The 權限's icons, as agy's own app shows them. */
const PERMISSION_ICONS = {
  "request-review": LockIcon,
  "always-proceed": ShieldAlertIcon,
};

const AGY_LABELS: Record<AgyOption["category"], string> = {
  model: "Antigravity 模型",
  thought_level: "思考程度",
  permission: "權限",
};

/**
 * The model and 思考程度 beside the chat. On Antigravity its own model, 思考程度 and 權限
 * follow, as it lists them, each a menu with what every choice does. A change applies from the next message, so it is locked while the AI works.
 */
export function ModelPicker({
  settings,
  disabled,
  onChange,
  agyOptions,
}: {
  settings: AiSettings;
  disabled: boolean;
  onChange: (patch: Partial<AiSettings>) => void;
  agyOptions: readonly AgyOption[];
}) {
  const onAgy = settings.model === "antigravity";
  return (
    <div className="flex flex-wrap items-center gap-0.5 px-2 pb-1">
      <PlainSelect
        aria-label="模型"
        disabled={disabled}
        value={settings.model}
        onChange={(e) =>
          onChange({ model: e.target.value as AiSettings["model"] })
        }
      >
        {Object.entries(MODEL_NAMES).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </PlainSelect>
      {onAgy ? (
        agyOptions.map((option) => (
          <AgyChoiceMenu
            key={option.category}
            label={AGY_LABELS[option.category]}
            option={option}
            disabled={disabled}
            onPick={(value) => onChange({ agy: { [option.category]: value } })}
            {...(option.category === "permission" && {
              icons: PERMISSION_ICONS,
              // At the end of the row, as in agy's own app.
              className: "ml-auto",
            })}
          />
        ))
      ) : (
        <PlainSelect
          aria-label="思考程度"
          disabled={disabled}
          value={settings.thinking}
          onChange={(e) =>
            onChange({ thinking: e.target.value as ThinkingLevel })
          }
        >
          {Object.entries(THINKING_NAMES).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </PlainSelect>
      )}
    </div>
  );
}
