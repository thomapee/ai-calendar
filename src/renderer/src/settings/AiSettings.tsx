import { useCallback, useEffect, useState } from "react";
import type { AiOptions } from "../../../shared/agent";
import type { Result } from "../../../shared/api";
import type { AiSettings as AiSettingsData } from "../../../shared/types";
import { Button } from "../ui/Button";
import { Field, inputClass } from "../ui/Field";

const THINKING: [AiSettingsData["thinking"], string][] = [
  ["off", "關"],
  ["low", "低"],
  ["medium", "中"],
  ["high", "高"],
];

/** A model is identified by provider and id; provider ids never contain a colon. */
const modelValue = (provider: string, id: string) => `${provider}:${id}`;

/** One provider's key: a field to paste it into, or 已設定. The key itself is never shown. */
function KeyRow({
  name,
  hasKey,
  disabled,
  onSave,
  onRemove,
}: {
  name: string;
  hasKey: boolean;
  disabled: boolean;
  onSave: (key: string) => Promise<boolean>;
  onRemove: () => void;
}) {
  const [draft, setDraft] = useState("");

  async function save() {
    if (await onSave(draft)) setDraft("");
  }

  return (
    <div className="flex items-center gap-2">
      <span className="w-28 shrink-0 text-[13px]">{name}</span>
      {hasKey ? (
        <>
          <span className="flex-1 text-[13px] text-ink-soft">已設定</span>
          <Button onClick={onRemove}>移除</Button>
        </>
      ) : (
        <>
          <input
            type="password"
            aria-label={`${name} API 金鑰`}
            autoComplete="off"
            disabled={disabled}
            className={inputClass}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button
            disabled={disabled || draft === ""}
            onClick={() => void save()}
          >
            儲存
          </Button>
        </>
      )}
    </div>
  );
}

/** 設定 → AI: model, API keys, 思考程度 and the system prompt. */
export function AiSettings({ settings }: { settings: AiSettingsData }) {
  const [options, setOptions] = useState<AiOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The prompt being typed; null while it shows the saved text.
  const [promptDraft, setPromptDraft] = useState<string | null>(null);

  const load = useCallback(
    () =>
      window.api.getAiOptions().then((r) => {
        if (r.ok) setOptions(r.value);
        else setError(r.error);
      }),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  /** Runs a change, shows its error, and reports whether it worked. */
  async function run(r: Promise<Result>, reload = false) {
    const result = await r;
    setError(result.ok ? null : result.error);
    if (result.ok && reload) await load();
    return result.ok;
  }

  const update = (patch: Partial<AiSettingsData>) =>
    run(window.api.updateAiSettings(patch));

  if (!options)
    return error ? (
      <p role="alert" className="text-[13px] text-danger">
        {error}
      </p>
    ) : null;

  const hasAnyKey = options.providers.some((p) => p.hasKey);
  const keysDisabled = !options.canStoreKeys;
  const prompt =
    promptDraft ?? settings.systemPrompt ?? options.defaultSystemPrompt;

  async function savePrompt() {
    if (promptDraft === null) return;
    const text = promptDraft.trim();
    const next =
      text === "" || text === options?.defaultSystemPrompt ? null : text;
    // A failed save keeps the draft, so nothing typed is lost.
    if (
      next === settings.systemPrompt ||
      (await update({ systemPrompt: next }))
    )
      setPromptDraft(null);
  }

  return (
    <section>
      <h2 className="mb-1 text-[15px] font-semibold">AI</h2>
      <p className="mb-4 text-[13px] text-ink-soft">
        AI 會在工作資料夾裡讀檔、寫檔、執行程式，幫你完成作業。
      </p>

      <div className="flex flex-col gap-4">
        <Field label="模型">
          <select
            className={inputClass}
            disabled={!hasAnyKey}
            value={modelValue(settings.provider, settings.model)}
            onChange={(e) => {
              const [provider, ...rest] = e.target.value.split(":");
              void update({ provider, model: rest.join(":") });
            }}
          >
            {options.providers
              .filter((p) => options.models.some((m) => m.provider === p.id))
              .map((p) => (
                <optgroup key={p.id} label={p.name}>
                  {options.models
                    .filter((m) => m.provider === p.id)
                    .map((m) => (
                      <option key={m.id} value={modelValue(p.id, m.id)}>
                        {m.name}
                      </option>
                    ))}
                </optgroup>
              ))}
          </select>
        </Field>
        {!hasAnyKey && (
          <p className="-mt-3 text-[12px] text-ink-soft">先貼上 API 金鑰</p>
        )}

        <div className="flex flex-col gap-2">
          <span className="text-[12px] text-ink-soft">API 金鑰</span>
          {keysDisabled && (
            <p className="text-[12px] text-danger">這台電腦無法安全保存金鑰</p>
          )}
          {options.providers.map((p) => (
            <KeyRow
              key={p.id}
              name={p.name}
              hasKey={p.hasKey}
              disabled={keysDisabled}
              onSave={(key) => run(window.api.setApiKey(p.id, key), true)}
              onRemove={() => void run(window.api.removeApiKey(p.id), true)}
            />
          ))}
        </div>

        <Field label="思考程度">
          <select
            className={inputClass}
            value={settings.thinking}
            onChange={(e) =>
              void update({
                thinking: e.target.value as AiSettingsData["thinking"],
              })
            }
          >
            {THINKING.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>

        <Field label="系統提示詞">
          <textarea
            rows={8}
            className="w-full resize-y rounded-md border border-line-strong bg-surface px-2.5 py-2 text-[13px] text-ink outline-none focus:border-ink"
            value={prompt}
            onChange={(e) => setPromptDraft(e.target.value)}
            onBlur={() => void savePrompt()}
          />
        </Field>
        {settings.systemPrompt !== null && (
          <div>
            <Button onClick={() => void update({ systemPrompt: null })}>
              還原預設
            </Button>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-3 text-[13px] text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
