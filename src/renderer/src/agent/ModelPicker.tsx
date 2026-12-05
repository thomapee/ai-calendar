import { MODEL_NAMES, THINKING_NAMES } from "../../../shared/agent";
import type { AiSettings, ThinkingLevel } from "../../../shared/types";

const selectClass =
  "h-7 rounded-md border border-line bg-surface px-1.5 text-[12px] text-ink-soft outline-none hover:text-ink focus:border-ink disabled:opacity-50";

/**
 * The model and 思考程度 beside the chat. A change applies from the next message, so it is
 * locked while the AI works.
 */
export function ModelPicker({
  settings,
  disabled,
  onChange,
}: {
  settings: AiSettings;
  disabled: boolean;
  onChange: (patch: Partial<AiSettings>) => void;
}) {
  return (
    <div className="flex gap-1.5 px-3 pb-1.5">
      <select
        aria-label="模型"
        className={selectClass}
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
      </select>
      <select
        aria-label="思考程度"
        className={selectClass}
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
      </select>
    </div>
  );
}
