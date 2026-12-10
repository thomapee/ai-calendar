import { useState } from "react";
import type { Result } from "../../../shared/api";
import { Button, inputClass } from "../ui";

/**
 * Antigravity not signed in, or 切換 Google 帳號 under way: 登入 Google opens Google's page in
 * the browser, which asks which account first. When it is signed in
 * there, the page shows a code: copied, the app takes it as the student comes back; it can also
 * be pasted here. The link opens the page again when the browser did not.
 */
export function AgySignIn({
  url,
  switching,
  run,
}: {
  /** Google's sign-in link while the sign-in waits for its code. */
  url: string | null;
  /** Signed in already: another account is being picked, which 取消 gives up. */
  switching: boolean;
  run: (call: Promise<Result<unknown>>) => Promise<boolean>;
}) {
  const [code, setCode] = useState("");

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-[15px]">
        {switching ? "切換 Google 帳號" : "Antigravity 還沒登入"}
      </p>
      {url === null ? (
        <>
          <p className="text-[13px] text-ink-soft">
            在瀏覽器登入你的 Google 帳號。
          </p>
          <Button
            variant="primary"
            onClick={() => void run(window.api.agentSignInAgy())}
          >
            登入 Google
          </Button>
        </>
      ) : (
        <>
          <p className="text-[13px] text-ink-soft">
            在瀏覽器登入後，按頁面上的「Copy to
            clipboard」，再回到這裡就完成了。
          </p>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="text-[13px] text-ink underline"
          >
            瀏覽器沒有打開？按這裡開登入頁
          </a>
          <form
            className="flex w-full max-w-72 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(window.api.agentFinishSignInAgy(code));
            }}
          >
            <input
              aria-label="登入代碼"
              placeholder="或貼上代碼"
              autoComplete="off"
              className={inputClass}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <Button type="submit" disabled={code.trim() === ""}>
              完成
            </Button>
          </form>
          {switching && (
            <Button onClick={() => void run(window.api.agentCancelSignInAgy())}>
              取消
            </Button>
          )}
        </>
      )}
    </div>
  );
}
