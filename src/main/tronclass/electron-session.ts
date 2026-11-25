import electron from "electron";
import { ActionError } from "../actions";
import { STOPPED } from "../browser";
import type { TronClassLogin } from "../../shared/tronclass-schools";
import type { TronClassCredentials } from "./credentials";
import { persistentCopies, schoolLogin } from "./login-site";

const PARTITION = "persist:tronclass";
const AUTO_WAIT_MS = 8_000;
const INTERACTIVE_TIMEOUT_MS = 180_000;
const FORM_WAIT_MS = 15_000;
const POLL_MS = 450;

export type TronClassUser = {
  id: number | null;
  name: string | null;
};

export type LoginOptions = {
  interactive?: boolean;
  signal?: AbortSignal;
  autoFill?: boolean;
  onAutoFillFailed?: () => Promise<void> | void;
  /** Never show the window: when the student would be needed, fail with `NEEDS_STUDENT`. */
  silent?: boolean;
};

export const NEEDS_STUDENT = "TronClass 需要學生登入";

export type TronClassTransport = {
  /** Performs an HTTP request carrying the persistent TronClass session cookies. */
  fetch(url: string, init?: RequestInit): Promise<Response>;
  /** Probes whether the current session is already authenticated, without opening any window. */
  probe(baseUrl: string, signal?: AbortSignal): Promise<TronClassUser | null>;
  /**
   * Signs into TronClass using `creds`. For a listed school (and unless `autoFill` is false) it
   * first fills and submits the school's sign-in page in a hidden window; otherwise, or when that
   * does not sign in, it shows the window so the student can finish signing in.
   * `onAutoFillFailed` runs when a submitted password did not sign in, unless the page asked
   * for its CAPTCHA.
   */
  login(
    creds: TronClassCredentials,
    options?: LoginOptions,
  ): Promise<TronClassUser>;
  /** Clears cookies and site storage for the TronClass partition. */
  clearSession(): Promise<void>;
};

let tronSession: Electron.Session | undefined;

function getSession(): Electron.Session {
  if (!tronSession) {
    tronSession = electron.session.fromPartition(PARTITION);
    tronSession.setPermissionRequestHandler((_wc, _perm, callback) =>
      callback(false),
    );
    tronSession.setPermissionCheckHandler(() => false);
    tronSession.on("will-download", (_e, item) => item.cancel());
  }
  return tronSession;
}

function isAllowedNav(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Whether the session is signed in: `/api/todos` (an endpoint every TronClass has; there is no
 * "current user" one) answers JSON when signed in and ends on the school's HTML login page when
 * not. TronClass gives no user name here, so the user is anonymous.
 */
export async function probeWithFetch(
  doFetch: (url: string, init?: RequestInit) => Promise<Response>,
  baseUrl: string,
  signal?: AbortSignal,
): Promise<TronClassUser | null> {
  try {
    const res = await doFetch(`${baseUrl}/api/todos`, {
      headers: {
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      signal,
    });
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    return res.ok && ct.includes("json") ? { id: null, name: null } : null;
  } catch (err) {
    if (signal?.aborted) throw new ActionError(STOPPED);
    if (err instanceof ActionError) throw err;
    return null;
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ActionError(STOPPED));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ActionError(STOPPED));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Set on the password field a submit was sent from, to tell its page from the one after. */
const SENT = "__aiCalendarSent";

/**
 * In-page script filling the school's account and password fields (native setter, so page
 * frameworks see the change) and, when `submit`, sending the form even with the CAPTCHA box
 * empty: the school signs in without it in practice. It re-checks the origin, since the page
 * may have moved on after its address was read.
 */
function fillScript(
  login: TronClassLogin,
  username: string,
  password: string,
  submit: boolean,
): string {
  return `(() => {
    if (location.origin !== ${JSON.stringify(`https://${login.host}`)}) return "no_form";
    const user = document.querySelector(${JSON.stringify(login.username)});
    const pass = document.querySelector(${JSON.stringify(login.password)});
    if (!(user instanceof HTMLInputElement) || !(pass instanceof HTMLInputElement) ||
      pass.type !== "password" || !pass.form) return "no_form";
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    for (const [el, v] of [[user, ${JSON.stringify(username)}], [pass, ${JSON.stringify(password)}]]) {
      set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    // A form that will not send as it is (a required CAPTCHA) is left filled for the student.
    if (!${submit} || !pass.form.checkValidity()) return "filled";
    pass.${SENT} = true;
    pass.form.requestSubmit();
    return "submitted";
  })()`;
}

/**
 * In-page script reading the outcome of a submit: "pending" until the sign-in form is back on a
 * new page, then "captcha" when a short error text (or an error field's value) names the
 * CAPTCHA, else "refused". The exact error markup is unknown, so it is read by text.
 */
function resultScript(login: TronClassLogin): string {
  return `(() => {
    const pass = document.querySelector(${JSON.stringify(login.password)});
    if (location.origin !== ${JSON.stringify(`https://${login.host}`)} || !pass ||
      pass.${SENT} || document.readyState === "loading") return "pending";
    const errors = Array.from(
      document.querySelectorAll('[role="alert"], [class*="error" i], [class*="alert" i], [id*="error" i]'),
      (el) => (el instanceof HTMLInputElement ? el.value : el.innerText || ""),
    ).filter((t) => t.length < 200);
    return /驗證碼|captcha/i.test(errors.join(" ")) ? "captcha" : "refused";
  })()`;
}

/** One login window shared by every caller waiting on it. */
type LoginRun = {
  promise: Promise<TronClassUser>;
  stop: AbortController;
  waiting: number;
  interactive: boolean;
  silent: boolean;
  win: Electron.BrowserWindow | null;
};

function showRunWindow(run: LoginRun): void {
  run.interactive = true;
  if (run.win && !run.win.isDestroyed() && !run.win.isVisible()) {
    run.win.show();
    run.win.focus();
  }
}

/**
 * Gives the session cookies of TronClass and its sign-in page a fixed expiry and writes them to
 * disk, so TronClass's own browser-session cookie survives an app restart.
 */
async function persistSession(baseUrl: string): Promise<void> {
  const cookies = getSession().cookies;
  const login = schoolLogin(baseUrl);
  const hosts = [new URL(baseUrl).hostname, ...(login ? [login.host] : [])];
  const copies = persistentCopies(await cookies.get({}), hosts, Date.now());
  for (const c of copies) await cookies.set(c).catch(() => undefined);
  await cookies.flushStore();
}

/** Electron-backed transport using a dedicated persistent session partition (`persist:tronclass`). */
export function createElectronTransport(): TronClassTransport {
  let current: LoginRun | null = null;

  const doFetch = (url: string, init?: RequestInit): Promise<Response> =>
    getSession().fetch(url, init);

  const probe = (
    baseUrl: string,
    signal?: AbortSignal,
  ): Promise<TronClassUser | null> => probeWithFetch(doFetch, baseUrl, signal);

  async function runLogin(
    creds: TronClassCredentials,
    run: LoginRun,
    { autoFill = true, onAutoFillFailed }: LoginOptions,
  ): Promise<TronClassUser> {
    const signal = run.stop.signal;
    if (!run.interactive) {
      const existing = await probe(creds.baseUrl, signal);
      if (existing) return existing;
    }
    if (signal.aborted) throw new ActionError(STOPPED);

    const sess = getSession();
    const win = new electron.BrowserWindow({
      width: 960,
      height: 720,
      show: run.interactive,
      title: "登入 TronClass",
      autoHideMenuBar: true,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        session: sess,
      },
    });
    run.win = win;

    let closedByUser = false;
    win.on("closed", () => {
      closedByUser = true;
    });

    const wc = win.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      if (isAllowedNav(url) && !win.isDestroyed()) void wc.loadURL(url);
      return { action: "deny" };
    });
    wc.on("will-navigate", (event, url) => {
      if (!isAllowedNav(url)) event.preventDefault();
    });

    const onAbort = () => {
      if (!win.isDestroyed()) win.destroy();
    };
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      await wc.loadURL(`${creds.baseUrl}/login`).catch(() => {
        // Redirects during login can reject loadURL with ERR_ABORTED; probing below checks real state.
      });

      const already = await probe(creds.baseUrl, signal);
      if (already) return already;

      // Auto-fill only a listed school's own sign-in page, and only while this saved password has
      // not been refused before.
      const login = autoFill ? schoolLogin(creds.baseUrl) : null;
      if (login) {
        const live = () => !closedByUser && !win.isDestroyed();
        // The password goes into a script only while the window is on the exact sign-in origin.
        const onLoginPage = async (script: () => string): Promise<string> => {
          try {
            if (new URL(wc.getURL()).origin !== `https://${login.host}`)
              return "";
            const r: unknown = await wc.executeJavaScript(script());
            return typeof r === "string" ? r : "";
          } catch {
            return "";
          }
        };
        const fill = (submit: boolean) => () =>
          fillScript(login, creds.username, creds.password, submit);

        let sent = false;
        const formDeadline = Date.now() + FORM_WAIT_MS;
        while (!sent && live() && Date.now() < formDeadline) {
          const user = await probe(creds.baseUrl, signal);
          if (user) return user;
          const filled = await onLoginPage(fill(true));
          sent = filled === "submitted";
          if (filled === "filled") break;
          if (!sent) await delay(300, signal);
        }

        if (sent) {
          let result = "pending";
          const deadline = Date.now() + AUTO_WAIT_MS;
          while (result === "pending" && live() && Date.now() < deadline) {
            await delay(POLL_MS, signal);
            const user = await probe(creds.baseUrl, signal);
            if (user) return user;
            result =
              (await onLoginPage(() => resultScript(login))) || "pending";
          }
          if (signal.aborted) throw new ActionError(STOPPED);
          // A CAPTCHA the school did ask for says nothing about the password: fill it in again
          // and leave the CAPTCHA to the student.
          if (result === "captcha") await onLoginPage(fill(false));
          // Never re-send a refused password on its own: school SSOs lock the account.
          else
            await Promise.resolve(onAutoFillFailed?.()).catch(() => undefined);
        }
      }

      // If auto-login did not sign in (CAPTCHA, 2FA, wrong password, unlisted school), the student finishes.
      if (run.silent && !run.interactive) throw new ActionError(NEEDS_STUDENT);
      showRunWindow(run);
      const interactiveDeadline = Date.now() + INTERACTIVE_TIMEOUT_MS;
      while (!closedByUser && !win.isDestroyed()) {
        if (signal.aborted) throw new ActionError(STOPPED);
        if (Date.now() > interactiveDeadline)
          throw new ActionError("登入 TronClass 逾時，請再試一次");
        const user = await probe(creds.baseUrl, signal);
        if (user) return user;
        await delay(900, signal);
      }

      // One final check in case the window closed right after login completed.
      const finalUser = await probe(creds.baseUrl, signal);
      if (finalUser) return finalUser;
      throw new ActionError("已取消登入 TronClass");
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (!win.isDestroyed()) win.destroy();
    }
  }

  /**
   * Waits for `run` on behalf of one caller: its own signal stops only its own wait, and the
   * window goes away once every waiting caller has stopped.
   */
  function waitFor(
    run: LoginRun,
    signal: AbortSignal | undefined,
  ): Promise<TronClassUser> {
    run.waiting++;
    return new Promise((resolve, reject) => {
      let left = false;
      const leave = () => {
        left = true;
        signal?.removeEventListener("abort", onAbort);
        run.waiting--;
      };
      const onAbort = () => {
        if (left) return;
        leave();
        reject(new ActionError(STOPPED));
        if (run.waiting === 0) {
          if (current === run) current = null;
          run.stop.abort();
        }
      };
      run.promise.then(
        (user) => {
          if (left) return;
          leave();
          resolve(user);
        },
        (err: unknown) => {
          if (left) return;
          leave();
          reject(err instanceof Error ? err : new Error(String(err)));
        },
      );
      if (signal?.aborted) onAbort();
      else signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  return {
    fetch: doFetch,
    async probe(baseUrl, signal) {
      const user = await probe(baseUrl, signal);
      if (user) await persistSession(baseUrl).catch(() => undefined);
      return user;
    },
    login(creds, options = {}) {
      if (!current) {
        const run: LoginRun = {
          promise: Promise.resolve(null as never),
          stop: new AbortController(),
          waiting: 0,
          interactive: options.interactive ?? false,
          silent: options.silent ?? false,
          win: null,
        };
        run.promise = runLogin(creds, run, options)
          .then(async (user) => {
            await persistSession(creds.baseUrl).catch(() => undefined);
            return user;
          })
          .finally(() => {
            if (current === run) current = null;
          });
        current = run;
      } else {
        if (!options.silent) current.silent = false;
        if (options.interactive) showRunWindow(current);
      }
      return waitFor(current, options.signal);
    },
    async clearSession() {
      await getSession().clearStorageData();
    },
  };
}
