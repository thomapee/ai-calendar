import { useCallback, useEffect, useState } from "react";
import type { TronClassStatus } from "../../../shared/tronclass";
import { TRONCLASS_SCHOOLS } from "../../../shared/tronclass-schools";
import { Button, Field, inputClass, useInlineError } from "../ui";

/** 設定 → TronClass: school URL, encrypted account/password, and session connection status. */
export function TronClassSettings() {
  const [status, setStatus] = useState<TronClassStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [other, setOther] = useState<boolean | null>(null);
  const { error, setError } = useInlineError();

  const load = useCallback(
    () =>
      window.api.getTronClassStatus().then((r) => {
        if (r.ok) {
          setStatus(r.value);
          setBaseUrl((prev) => prev || r.value.baseUrl);
          setUsername((prev) => prev || r.value.username);
        } else {
          setError(r.error);
        }
      }),
    [setError],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (!status)
    return error ? (
      <p role="alert" className="text-[13px] text-danger">
        {error}
      </p>
    ) : null;

  const known = TRONCLASS_SCHOOLS.some((s) => s.url === baseUrl.trim());
  const isOther = other ?? (baseUrl.trim() !== "" && !known);
  const schoolUrl = isOther
    ? baseUrl
    : known
      ? baseUrl
      : (TRONCLASS_SCHOOLS[0]?.url ?? "");
  const showForm = !status.configured || editing;
  const disabled = busy || !status.canStore;
  const canSubmit =
    !disabled &&
    schoolUrl.trim() !== "" &&
    username.trim() !== "" &&
    password !== "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const r = await window.api.saveTronClassAccount({
        baseUrl: schoolUrl.trim(),
        username: username.trim(),
        password,
      });
      if (r.ok) {
        setStatus(r.value);
        setBaseUrl(r.value.baseUrl);
        setUsername(r.value.username);
        setPassword("");
        setEditing(false);
      } else {
        setError(r.error);
      }
    } finally {
      setBusy(false);
    }
  }

  async function login() {
    setBusy(true);
    setError(null);
    try {
      const r = await window.api.loginTronClass();
      if (r.ok) setStatus(r.value);
      else setError(r.error);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const r = await window.api.removeTronClassAccount();
      if (r.ok) {
        setPassword("");
        setBaseUrl("");
        setOther(null);
        setUsername("");
        setEditing(false);
        await load();
      } else {
        setError(r.error);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2 className="mb-1 text-[15px] font-semibold">TronClass</h2>
      <p className="mb-4 text-[13px] text-ink-soft">
        連接學校的 TronClass 平台後，AI
        可以直接查詢課程、作業、教材、公告、測驗與成績，並把檔案下載到課程資料夾。帳號密碼會以本機安全儲存加密保存。
      </p>

      {!status.canStore && (
        <p className="mb-3 text-[12px] text-danger">
          這台電腦無法安全保存帳號密碼
        </p>
      )}

      {!showForm ? (
        <div className="flex flex-col gap-3 rounded-md border border-line bg-paper p-3.5">
          <div className="flex flex-col gap-1 text-[13px]">
            <span className="font-medium">
              {status.loggedIn
                ? `已連線（${status.userName ?? status.username}）`
                : "已儲存帳號（尚未登入或階段已過期）"}
            </span>
            <span className="text-ink-soft">網址：{status.baseUrl}</span>
            <span className="text-ink-soft">帳號：{status.username}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={busy} onClick={() => void login()}>
              {busy ? "登入中…" : status.loggedIn ? "重新驗證" : "立即登入"}
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setBaseUrl(status.baseUrl);
                setUsername(status.username);
                setPassword("");
                setEditing(true);
              }}
            >
              修改帳號
            </Button>
            <Button disabled={busy} onClick={() => void remove()}>
              移除
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void save(e)} className="flex flex-col gap-3">
          <Field label="學校">
            <select
              aria-label="學校"
              disabled={disabled}
              className={inputClass}
              value={isOther ? "" : schoolUrl}
              onChange={(e) => {
                setOther(e.target.value === "");
                if (e.target.value) setBaseUrl(e.target.value);
              }}
            >
              {TRONCLASS_SCHOOLS.map((s) => (
                <option key={s.url} value={s.url}>
                  {s.name}
                </option>
              ))}
              <option value="">其他學校</option>
            </select>
          </Field>
          {isOther && (
            <Field label="學校 TronClass 網址">
              <input
                type="text"
                aria-label="學校 TronClass 網址"
                placeholder="https://eclass.school.edu.tw"
                disabled={disabled}
                className={inputClass}
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="帳號">
              <input
                type="text"
                aria-label="TronClass 帳號"
                autoComplete="off"
                placeholder="學號或登入帳號"
                disabled={disabled}
                className={inputClass}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </Field>
            <Field label="密碼">
              <input
                type="password"
                aria-label="TronClass 密碼"
                autoComplete="off"
                disabled={disabled}
                className={inputClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          </div>
          <p className="text-[12px] text-ink-soft">
            登入階段過期時會自動重新登入；若學校需要驗證碼或雙重驗證，會自動開啟視窗讓你完成。
          </p>
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={!canSubmit}>
              {busy ? "登入中…" : "儲存並登入"}
            </Button>
            {status.configured && (
              <Button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPassword("");
                  setEditing(false);
                }}
              >
                取消
              </Button>
            )}
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="mt-3 text-[13px] text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
