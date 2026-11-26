import { useEffect, useState } from "react";
import type { AppState, Result } from "../../../shared/api";
import { fromMinutes } from "../../../shared/calendar";
import type { WeekSettingsPatch } from "../../../shared/types";
import { Button, Field, inputClass, useInlineError } from "../ui";
import { AiSettings } from "./AiSettings";
import { CategoryList } from "./CategoryList";
import { TronClassSettings } from "./TronClassSettings";

/** The 工作資料夾 as the student knows it. */
const displayRoot = (data: AppState["data"]) =>
  data.settings.workspaceRoot ?? "文件\\AI日曆";

const HOURS = Array.from({ length: 24 }, (_, h) => fromMinutes(h * 60));

export function SettingsScreen({
  state,
  onBack,
}: {
  state: AppState;
  onBack: () => void;
}) {
  const { categories, settings } = state.data;
  const { error, run } = useInlineError();
  const [version, setVersion] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    void window.api.appVersion().then(setVersion);
  }, []);

  const update = (patch: WeekSettingsPatch) =>
    void run(window.api.updateSettings(patch));
  const report = (call: Promise<Result<unknown>>) => void run(call);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-5">
        <Button onClick={onBack}>← 返回</Button>
        <h1 className="text-[18px] font-semibold tracking-tight">設定</h1>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[560px] flex-col gap-10 px-5 py-8">
          <section>
            <h2 className="mb-1 text-[15px] font-semibold">類別</h2>
            <p className="mb-4 text-[13px] text-ink-soft">
              行程在週曆上用類別的顏色顯示。
            </p>
            <CategoryList
              categories={categories}
              onAdd={(input) => window.api.addCategory(input)}
              onUpdate={(id, patch) => window.api.updateCategory(id, patch)}
              onDelete={(id) => window.api.deleteCategory(id)}
            />
          </section>

          <section>
            <h2 className="mb-4 text-[15px] font-semibold">週曆</h2>
            <div className="grid grid-cols-2 gap-3">
              <Field label="每週第一天">
                <select
                  className={inputClass}
                  value={settings.weekStartsOn}
                  onChange={(e) =>
                    update({ weekStartsOn: Number(e.target.value) as 0 | 1 })
                  }
                >
                  <option value={1}>週一</option>
                  <option value={0}>週日</option>
                </select>
              </Field>
              <Field label="時間刻度">
                <select
                  className={inputClass}
                  value={settings.slotMinutes}
                  onChange={(e) =>
                    update({
                      slotMinutes: Number(e.target.value) as 15 | 30 | 60,
                    })
                  }
                >
                  <option value={15}>15 分鐘</option>
                  <option value={30}>30 分鐘</option>
                  <option value={60}>1 小時</option>
                </select>
              </Field>
              <Field label="顯示時間：開始">
                <select
                  className={inputClass}
                  value={settings.dayStart}
                  onChange={(e) => update({ dayStart: e.target.value })}
                >
                  {HOURS.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
              </Field>
              <Field label="顯示時間：結束">
                <select
                  className={inputClass}
                  value={settings.dayEnd}
                  onChange={(e) => update({ dayEnd: e.target.value })}
                >
                  {HOURS.slice(1).map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
              </Field>
            </div>
          </section>

          <section>
            <h2 className="mb-1 text-[15px] font-semibold">工作資料夾</h2>
            <p className="mb-4 text-[13px] text-ink-soft">
              每個課程的教材，和每份作業的附件、產出，都放在這裡的資料夾。
            </p>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate rounded-md border border-line bg-paper px-2.5 py-2 text-[14px]">
                {displayRoot(state.data)}
              </span>
              <Button onClick={() => report(window.api.chooseWorkspaceRoot())}>
                變更
              </Button>
              {settings.workspaceRoot !== null && (
                <Button onClick={() => report(window.api.resetWorkspaceRoot())}>
                  還原預設
                </Button>
              )}
            </div>
            <p className="mt-2 text-[12px] text-ink-soft">
              變更位置不會搬移檔案，請先在檔案總管把資料夾搬過去。
            </p>
          </section>

          <AiSettings settings={settings.ai} />

          <TronClassSettings />

          <section>
            <h2 className="mb-1 text-[15px] font-semibold">清空所有資料</h2>
            <p className="mb-4 text-[13px] text-ink-soft">
              行程、課程、作業、類別、設定、AI 對話、API 金鑰和 TronClass
              帳號都會刪除，無法復原；工作資料夾會移到資源回收筒。之後 AI日曆
              會重新開啟。
            </p>
            {clearing ? (
              <div className="flex items-center gap-2">
                <Button onClick={() => setClearing(false)}>取消</Button>
                <Button
                  variant="danger"
                  onClick={() => report(window.api.clearAllData())}
                >
                  確定清空
                </Button>
              </div>
            ) : (
              <Button variant="danger" onClick={() => setClearing(true)}>
                清空所有資料
              </Button>
            )}
          </section>

          {error && (
            <p role="alert" className="text-[13px] text-danger">
              {error}
            </p>
          )}

          {version !== null && (
            <p className="text-center text-[12px] text-ink-soft">
              AI日曆 {version}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
