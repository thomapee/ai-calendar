import electron from "electron";
import { ActionError } from "../actions";
import { STOPPED } from "../browser";
import type { TronClassCredentials } from "./credentials";
import { NCUE_TRONCLASS } from "./ncue";

const PARTITION = "persist:tronclass";
// NetIQ → Keycloak → TronClass can take a while; too short a wait marks a good password refused.
const AUTO_WAIT_MS = 20_000;
const WINDOW_TIMEOUT_MS = 180_000;
const FORM_WAIT_MS = 15_000;
const POLL_MS = 450;
const PROBE_TIMEOUT_MS = 30_000;

/** What a sign-in the saved password could not finish asks of the student. */
export const SIGN_IN_IN_SETTINGS =
  "TronClass 需要重新登入，請到 設定 → TronClass 按「立即登入」";

export type LoginOptions = {
  /**
   * The student asked for this sign-in in 設定, so a window may open for them to finish it.
   * Otherwise (a background check, the AI) only the saved password is tried, unseen.
   */
  show?: boolean;
  signal?: AbortSignal;
  autoFill?: boolean;
  /**
   * Called with true before the saved password is submitted, and with false once it signed in
   * (or was never submitted): a run cut short in between leaves it marked failed, so a password
   * changed elsewhere is never sent again and again until the school locks the account.
   */
  onAutoFill?: (failed: boolean) => Promise<void> | void;
};

export type TronClassTransport = {
  /** Performs an HTTP request carrying the persistent TronClass session cookies. */
  fetch(url: string, init?: RequestInit): Promise<Response>;
  /** Whether the session is signed in, found out without opening any window. */
  probe(signal?: AbortSignal): Promise<boolean>;
  /**
   * Signs into TronClass using `creds`. Unless `autoFill` is false it first follows NCUE's
   * route to its sign-in page and fills and submits it in a hidden window; when that does not
   * sign in, it shows the window for the student to finish (`show`) or throws
   * `SIGN_IN_IN_SETTINGS`. `onAutoFill` hears when a submitted password did not sign in.
   */
  login(creds: TronClassCredentials, options?: LoginOptions): Promise<void>;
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

/** The login window stays on the school's own sites, so no other site shares its cookies. */
function isAllowedNav(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return (
      u.protocol === "https:" &&
      (u.hostname === "ncue.edu.tw" || u.hostname.endsWith(".ncue.edu.tw"))
    );
  } catch {
    return false;
  }
}

const SERVER_DOWN = "學校 TronClass 伺服器暫時有問題，請稍後再試";
const MAINTENANCE = "學校 TronClass 正在維護，請稍後再試";
const OFFLINE = "連不上學校 TronClass 伺服器，請檢查網路";

/**
 * Whether the session is signed in: `/api/todos` (there is no "current user" endpoint) answers
 * JSON when signed in and ends on the school's HTML login page when not. `strict`: a server
 * that is down or out of reach throws instead of counting as signed out, so no login window
 * opens for it.
 */
export async function probeWithFetch(
  doFetch: (url: string, init?: RequestInit) => Promise<Response>,
  signal?: AbortSignal,
  strict = false,
): Promise<boolean> {
  let res: Response;
  try {
    res = await doFetch(`${NCUE_TRONCLASS}/api/todos`, {
      headers: {
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)])
        : AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch (err) {
    if (signal?.aborted) throw new ActionError(STOPPED);
    if (err instanceof ActionError) throw err;
    if (strict) throw new ActionError(OFFLINE);
    return false;
  }
  const ct = (res.headers.get("content-type") ?? "").toLowerCase();
  // A page of TronClass's own, not the school's login, saying so is maintenance.
  if (strict && !ct.includes("json") && isTronClassPage(res)) {
    const text = await res.text().catch(() => "");
    if (/維護|maintenance/i.test(text)) throw new ActionError(MAINTENANCE);
  }
  if (strict && (res.status >= 500 || res.status === 429))
    throw new ActionError(SERVER_DOWN);
  return res.ok && ct.includes("json");
}

function isTronClassPage(res: Response): boolean {
  try {
    return new URL(res.url || NCUE_TRONCLASS).origin === NCUE_TRONCLASS;
  } catch {
    return false;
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

/** In-page script giving the href of the school's link to its sign-in page, or "". */
function linkScript(entry: { host: string; link: string }): string {
  return `(() => {
    if (location.origin !== ${JSON.stringify(`https://${entry.host}`)}) return "";
    const a = document.querySelector(${JSON.stringify(entry.link)});
    return a instanceof HTMLAnchorElement ? a.href : "";
  })()`;
}

/**
 * In-page script filling the school's account and password fields (native setter, so page
 * frameworks see the change) and submitting the form. It re-checks the origin, since the page
 * may have moved on after its address was read.
 */
function fillScript(
  login: typeof NCUE_LOGIN,
  username: string,
  password: string,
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
    const button = pass.form.querySelector('[type="submit"]');
    if (button) button.click();
    else pass.form.requestSubmit();
    return "submitted";
  })()`;
}

/** In-page script giving "form" while the school's password field is still on the page. */
function formScript(login: typeof NCUE_LOGIN): string {
  return `(() => {
    if (location.origin !== ${JSON.stringify(`https://${login.host}`)}) return "";
    const pass = document.querySelector(${JSON.stringify(login.password)});
    return pass instanceof HTMLInputElement && pass.type === "password" ? "form" : "";
  })()`;
}

/**
 * NCUE's sign-in. Keycloak's own form asks for a CAPTCHA; its 統一身份認證登入 link leads to the
 * school's NetIQ sign-in, which does not.
 */
const NCUE_LOGIN = {
  entry: { host: "identity.ncue.edu.tw", link: "a.sso-login-link" },
  host: "nam.ncue.edu.tw",
  username: "#Ecom_User_ID",
  password: "#Ecom_Password",
} as const;

/** The fields of an Electron cookie that `persistentCopies` reads. */
export type StoredCookie = {
  name: string;
  value: string;
  domain?: string;
  hostOnly?: boolean;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  session?: boolean;
  sameSite?: "unspecified" | "no_restriction" | "lax" | "strict";
};

export type CookieToSet = {
  url: string;
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "unspecified" | "no_restriction" | "lax" | "strict";
  expirationDate: number;
};

/**
 * The session cookies (no expiry) sent to any of `hosts` (TronClass and its sign-in page),
 * re-set to last `days` days so a sign-in survives app restarts. Other cookies are left alone.
 */
export function persistentCopies(
  cookies: readonly StoredCookie[],
  hosts: readonly string[],
  nowMs: number,
  days = 30,
): CookieToSet[] {
  const expirationDate = Math.floor(nowMs / 1000) + days * 86_400;
  const sentTo = (c: StoredCookie, d: string) =>
    hosts.some((h) => h === d || (!c.hostOnly && h.endsWith(`.${d}`)));
  return cookies
    .filter((c) => c.session !== false && c.domain)
    .filter((c) => sentTo(c, (c.domain ?? "").replace(/^\./, "")))
    .map((c) => {
      const host = (c.domain ?? "").replace(/^\./, "");
      const path = c.path ?? "/";
      return {
        url: `${c.secure ? "https" : "http"}://${host}${path}`,
        name: c.name,
        value: c.value,
        ...(c.hostOnly ? {} : { domain: c.domain }),
        path,
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        expirationDate,
      };
    });
}

/** One login window shared by every caller waiting on it. */
type LoginRun = {
  promise: Promise<void>;
  stop: AbortController;
  waiting: number;
  /** Whether a caller waiting on it may see its window (`LoginOptions.show`). */
  show: boolean;
};

/**
 * Gives the session cookies of TronClass and its sign-in route a fixed expiry and writes them to
 * disk, so TronClass's own browser-session cookie survives an app restart.
 */
async function persistSession(): Promise<void> {
  const cookies = getSession().cookies;
  const hosts = [
    new URL(NCUE_TRONCLASS).hostname,
    NCUE_LOGIN.host,
    NCUE_LOGIN.entry.host,
  ];
  const copies = persistentCopies(await cookies.get({}), hosts, Date.now());
  for (const c of copies) await cookies.set(c).catch(() => undefined);
  await cookies.flushStore();
}

/** Electron-backed transport using a dedicated persistent session partition (`persist:tronclass`). */
export function createElectronTransport(): TronClassTransport {
  let current: LoginRun | null = null;

  const doFetch = (url: string, init?: RequestInit): Promise<Response> =>
    getSession().fetch(url, init);

  const probe = (signal?: AbortSignal) => probeWithFetch(doFetch, signal);

  async function runLogin(
    creds: TronClassCredentials,
    run: LoginRun,
    { autoFill = true, onAutoFill }: LoginOptions,
  ): Promise<void> {
    const signal = run.stop.signal;
    if (await probeWithFetch(doFetch, signal, true)) return;
    if (signal.aborted) throw new ActionError(STOPPED);

    const sess = getSession();
    const win = new electron.BrowserWindow({
      width: 960,
      height: 720,
      show: false,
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
      await wc.loadURL(`${NCUE_TRONCLASS}/login`).catch(() => {
        // Redirects during login can reject loadURL with ERR_ABORTED; probing below checks real state.
      });

      if (await probe(signal)) return;

      // Auto-fill only along NCUE's own route to its sign-in page, and only while this saved
      // password has not been refused before.
      const login = NCUE_LOGIN;
      if (autoFill) {
        const live = () => !closedByUser && !win.isDestroyed();
        const isOn = (url: string, host: string) => {
          try {
            return new URL(url).origin === `https://${host}`;
          } catch {
            return false;
          }
        };
        // A script (the password's above all) goes only to a page on exactly its host.
        const runOn = async (host: string, script: string): Promise<string> => {
          if (!isOn(wc.getURL(), host)) return "";
          try {
            const r: unknown = await wc.executeJavaScript(script);
            return typeof r === "string" ? r : "";
          } catch {
            return "";
          }
        };

        const mark = (failed: boolean) =>
          Promise.resolve(onAutoFill?.(failed)).catch(() => undefined);
        let marked = false;
        let sent = false;
        let followed = false;
        const formDeadline = Date.now() + FORM_WAIT_MS;
        while (!sent && live() && Date.now() < formDeadline) {
          if (await probe(signal)) return;
          const { entry } = login;
          if (!followed) {
            // The link leads on only within the entry page's own host.
            const href = await runOn(entry.host, linkScript(entry));
            if (isOn(href, entry.host)) {
              followed = true;
              await wc.loadURL(href).catch(() => undefined);
              continue;
            }
          }
          if (!marked && isOn(wc.getURL(), login.host)) {
            await mark(true);
            marked = true;
          }
          sent =
            (await runOn(
              login.host,
              fillScript(login, creds.username, creds.password),
            )) === "submitted";
          if (!sent) await delay(300, signal);
        }

        if (sent) {
          const deadline = Date.now() + AUTO_WAIT_MS;
          while (live() && Date.now() < deadline) {
            await delay(POLL_MS, signal);
            if (await probe(signal)) {
              await mark(false);
              return;
            }
          }
          if (signal.aborted) throw new ActionError(STOPPED);
          // A refused password leaves the school's form on the page, and the mark stays: it is
          // never re-sent on its own. With the form gone (a second step, a slow hand-over) the
          // password was taken, and the student finishes in the window.
          if ((await runOn(login.host, formScript(login))) !== "form")
            await mark(false);
        } else if (marked) await mark(false);
      }

      // If auto-login did not sign in (2FA, wrong password), the student finishes.
      if (!run.show) throw new ActionError(SIGN_IN_IN_SETTINGS);
      win.show();
      win.focus();
      const deadline = Date.now() + WINDOW_TIMEOUT_MS;
      while (!closedByUser && !win.isDestroyed()) {
        if (signal.aborted) throw new ActionError(STOPPED);
        if (Date.now() > deadline)
          throw new ActionError("登入 TronClass 逾時，請再試一次");
        if (await probe(signal)) return;
        await delay(900, signal);
      }

      // One final check in case the window closed right after login completed.
      if (await probe(signal)) return;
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
  ): Promise<void> {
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
        () => {
          if (left) return;
          leave();
          resolve();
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
    async probe(signal) {
      const signedIn = await probe(signal);
      if (signedIn) await persistSession().catch(() => undefined);
      return signedIn;
    },
    login(creds, options = {}) {
      if (!current) {
        const run: LoginRun = {
          promise: Promise.resolve(),
          stop: new AbortController(),
          waiting: 0,
          show: options.show ?? false,
        };
        run.promise = runLogin(creds, run, options)
          .then(() => persistSession().catch(() => undefined))
          .finally(() => {
            if (current === run) current = null;
          });
        current = run;
      } else if (options.show) current.show = true;
      return waitFor(current, options.signal);
    },
    async clearSession() {
      // A sign-in still running belongs to the account being replaced or removed.
      if (current) {
        current.stop.abort();
        current = null;
      }
      await getSession().clearStorageData();
    },
  };
}
