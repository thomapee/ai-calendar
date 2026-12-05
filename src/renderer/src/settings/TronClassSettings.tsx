import { useCallback, useEffect, useRef, useState } from "react";
import type { TronClassStatus } from "../../../shared/tronclass";
import { Button, Field, inputClass, useInlineError } from "../ui";

/** 設定 → TronClass: NCUE account and password (encrypted), and the session's connection status. */
export function TronClassSettings() {
  const [status, setStatus] = useState<TronClassStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const { error, setError } = useInlineError();
  // Bumped by every save, sign-in and removal: a status asked for before one is out of date.
  const changes = useRef(0);

  const load = useCallback(
    (probe = true) => {
      const asked = changes.current;
      return window.api.getTronClassStatus(probe).then((r) => {
        if (asked !== changes.current) return;
        if (r.ok) {
          setStatus(r.value);
          setUsername((prev) => prev || r.value.username);
        } else {
          setError(r.error);
        }
      });
    },
    [setError],
  );

  // The account shows at once; whether it is signed in follows when TronClass answers.
  useEffect(() => {
    void load(false).then(() => load());
  }, [load]);

  if (!status)
    return error ? (
      <p role="alert" className="text-[13px] text-danger">
        {error}
      </p>
    ) : null;

  const showForm = !status.configured || editing;
  const disabled = busy || !status.canStore;
  const canSubmit = !disabled && username.trim() !== "" && password !== "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    changes.current++;
    setBusy(true);
    setError(null);
    try {
      const r = await window.api.saveTronClassAccount({
        username: username.trim(),
        password,
      });
      if (r.ok) {
        setStatus(r.value);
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
    changes.current++;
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
    changes.current++;
    setBusy(true);
    setError(null);
    try {
      const r = await window.api.removeTronClassAccount();
      if (r.ok) {
        setPassword("");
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
        連接彰師大的 TronClass 後，課程和作業會自動抓進
        app，教材可以下載到課程資料夾，完成的作業可以繳交回去。帳號密碼會以本機安全儲存加密保存。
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
              {status.loggedIn === null
                ? "已儲存帳號（確認登入狀態中…）"
                : status.loggedIn
                  ? `已連線（${status.username}）`
                  : "已儲存帳號（尚未登入或階段已過期）"}
            </span>
            <span className="text-ink-soft">帳號：{status.username}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {status.loggedIn === false && (
              <Button disabled={busy} onClick={() => void login()}>
                {busy ? "登入中…" : "立即登入"}
              </Button>
            )}
            <Button
              disabled={busy}
              onClick={() => {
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
