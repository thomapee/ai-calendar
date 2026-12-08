import {
  MODEL_NAMES,
  THINKING_NAMES,
  type AgyModes,
} from "../../../shared/agent";
import type { AiSettings, ThinkingLevel } from "../../../shared/types";

const selectClass =
  "h-7 rounded-md border border-line bg-surface px-1.5 text-[12px] text-ink-soft outline-none hover:text-ink focus:border-ink disabled:opacity-50";

/**
 * The model and 思考程度 beside the chat, and Antigravity's own modes while it is the model. A
 * change applies from the next message, so it is locked while the AI works.
 */
export function ModelPicker({
  settings,
  disabled,
  onChange,
  agyModes,
  onAgyMode,
}: {
  settings: AiSettings;
  disabled: boolean;
  onChange: (patch: Partial<AiSettings>) => void;
  agyModes: AgyModes | null;
  onAgyMode: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5 px-3 pb-1.5">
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
      {agyModes && (
        <select
          aria-label="Antigravity 模式"
          className={selectClass}
          disabled={disabled}
          value={agyModes.value}
          title={
            agyModes.options.find((o) => o.value === agyModes.value)
              ?.description
          }
          onChange={(e) => onAgyMode(e.target.value)}
        >
          {agyModes.options.map((o) => (
            <option key={o.value} value={o.value} title={o.description}>
              {o.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
