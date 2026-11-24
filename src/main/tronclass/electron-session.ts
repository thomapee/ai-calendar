import electron from "electron";
import { ActionError } from "../actions";
import { STOPPED } from "../browser";
import type { TronClassCredentials } from "./credentials";
import {
  autoFillAllowed,
  persistentCopies,
  ssoTargetAllowed,
} from "./login-site";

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
  /** Never show the window: when the student would be needed, fail instead (keep-alive). */
  silent?: boolean;
};

export const NEEDS_STUDENT = "TronClass 需要學生登入";

export type TronClassTransport = {
  /** Performs an HTTP request carrying the persistent TronClass session cookies. */
  fetch(url: string, init?: RequestInit): Promise<Response>;
  /** Probes whether the current session is already authenticated, without opening any window. */
  probe(baseUrl: string, signal?: AbortSignal): Promise<TronClassUser | null>;
  /**
   * Signs into TronClass using `creds`. Tries headless auto-fill first (unless `autoFill` is
   * false); if CAPTCHA, 2FA, wrong credentials, or an unrecognized form is encountered (or
   * `interactive` is true), shows the window so the student can finish signing in.
   * `onAutoFillFailed` runs when a submitted password did not sign in within the wait.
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

/**
 * In-page finder for the school's 單一登入 link (Keycloak's CAPTCHA form cannot sign in; its
 * `a.sso-login-link` leads to the school's own login page). Returns its href or "".
 */
const FIND_SSO_SCRIPT = `(() => {
  const els = Array.from(document.querySelectorAll("a[href], button[formaction]"));
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const hit = els.find((el) => visible(el) &&
    (/(^|[\\s_-])sso([\\s_-]|$)/i.test(el.className || "") || /單一登入|SSO/.test((el.innerText || "").trim())));
  return hit ? (hit.href || hit.formAction || "") : "";
})()`;

/**
 * In-page auto-fill helper run inside the TronClass login window.
 * Fills username + password using native value setters so SPA frameworks observe the change, then
 * submits the form; on a CAPTCHA page (never solved or bypassed) it fills them and leaves the
 * CAPTCHA and the submit to the student.
 */
function buildAutoFillScript(
  username: string,
  password: string,
  origin: string,
): string {
  const userJson = JSON.stringify(username);
  const passJson = JSON.stringify(password);
  return `(() => {
    // The page may have moved on since its address was checked.
    if (location.origin !== ${JSON.stringify(origin)}) return "no_form";
    const visible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const captchaSelectors = [
      'iframe[src*="recaptcha"]',
      'iframe[src*="hcaptcha"]',
      'iframe[src*="turnstile"]',
      'input[name*="captcha" i]',
      'input[id*="captcha" i]',
      'input[placeholder*="驗證碼"]',
      'input[placeholder*="captcha" i]',
      'img[src*="captcha" i]',
      'img[alt*="驗證碼"]',
      '[class*="g-recaptcha"]',
      '[class*="h-captcha"]',
      '[class*="cf-turnstile"]'
    ];
    const isCaptcha = (el) => el.matches(captchaSelectors.join(","));
    const captcha = Array.from(document.querySelectorAll(captchaSelectors.join(","))).find(visible);

    const passInput = Array.from(document.querySelectorAll('input[type="password"]')).find(visible);
    if (!passInput) return captcha ? "needs_human" : "no_form";

    const form = passInput.form || passInput.closest("form") || document;
    const userSelectors = [
      'input[name="user_name"]',
      'input[name="username"]',
      'input[name="account"]',
      'input[name="user"]',
      'input[name="login"]',
      'input[name="uid"]',
      'input[id*="username" i]',
      'input[id*="user_name" i]',
      'input[id*="account" i]',
      'input[type="email"]',
      'input[type="text"]'
    ];
    let userInput = null;
    for (const sel of userSelectors) {
      const found = Array.from(form.querySelectorAll(sel)).find((el) => visible(el) && el !== passInput && !isCaptcha(el) && !el.disabled && !el.readOnly);
      if (found) { userInput = found; break; }
    }
    if (!userInput) return captcha ? "needs_human" : "no_form";

    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    const fill = (el, val) => {
      el.focus();
      if (setter) setter.call(el, val);
      else el.value = val;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };

    fill(userInput, ${userJson});
    fill(passInput, ${passJson});

    // A CAPTCHA is the student's to type: leave the account filled in, the cursor in the CAPTCHA
    // box, and submit nothing.
    if (captcha) {
      if (captcha.tagName === "INPUT") captcha.focus();
      return "needs_human";
    }

    const submitCandidates = Array.from(form.querySelectorAll('button, input[type="submit"], a[role="button"]')).filter(visible);
    const submitBtn =
      submitCandidates.find((el) => el.type === "submit") ||
      submitCandidates.find((el) => /登入|登錄|login|sign\\s*in/i.test((el.innerText || el.value || "").trim()));

    if (submitBtn) {
      submitBtn.click();
      return "submitted";
    }
    if (passInput.form) {
      if (typeof passInput.form.requestSubmit === "function") passInput.form.requestSubmit();
      else passInput.form.submit();
      return "submitted";
    }
    return "no_form";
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
 * Gives the school site's session cookies a fixed expiry and writes them to disk, so TronClass's
 * own browser-session cookie survives an app restart.
 */
async function persistSession(baseUrl: string): Promise<void> {
  const cookies = getSession().cookies;
  const copies = persistentCopies(await cookies.get({}), baseUrl, Date.now());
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

  /** Follows the school's SSO link on the current page, if it has one on the school's site. */
  async function followSso(
    wc: Electron.WebContents,
    baseUrl: string,
    followed: Set<string>,
  ): Promise<boolean> {
    if (!autoFillAllowed(wc.getURL(), baseUrl)) return false;
    let href: unknown;
    try {
      href = await wc.executeJavaScript(FIND_SSO_SCRIPT);
    } catch {
      return false;
    }
    if (
      typeof href !== "string" ||
      followed.has(href) ||
      !ssoTargetAllowed(href, baseUrl)
    )
      return false;
    followed.add(href);
    await wc.loadURL(href).catch(() => undefined);
    return true;
  }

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

      // Try auto-filling once (works for direct username/password login pages and SPAs), only on
      // the school's own site and only while this saved password has not been refused before.
      let autoResult: string = "no_form";
      const followed = new Set<string>();
      const formDeadline = Date.now() + FORM_WAIT_MS;
      while (!closedByUser && !win.isDestroyed() && Date.now() < formDeadline) {
        if (signal.aborted) throw new ActionError(STOPPED);
        const page = wc.getURL();
        if (await followSso(wc, creds.baseUrl, followed)) continue;
        if (!autoFill || !autoFillAllowed(page, creds.baseUrl)) break;
        try {
          const r: unknown = await wc.executeJavaScript(
            buildAutoFillScript(
              creds.username,
              creds.password,
              new URL(page).origin,
            ),
          );
          autoResult = typeof r === "string" ? r : "no_form";
        } catch {
          autoResult = "no_form";
        }
        if (autoResult === "submitted" || autoResult === "needs_human") break;
        const user = await probe(creds.baseUrl, signal);
        if (user) return user;
        await delay(300, signal);
      }

      if (autoResult === "submitted") {
        const autoDeadline = Date.now() + AUTO_WAIT_MS;
        while (
          !closedByUser &&
          !win.isDestroyed() &&
          Date.now() < autoDeadline
        ) {
          if (signal.aborted) throw new ActionError(STOPPED);
          const user = await probe(creds.baseUrl, signal);
          if (user) return user;
          await delay(POLL_MS, signal);
        }
        if (signal.aborted) throw new ActionError(STOPPED);
        // Never re-send a refused password on its own: school SSOs lock the account.
        await Promise.resolve(onAutoFillFailed?.()).catch(() => undefined);
      }

      // If auto-login didn't finish (e.g. CAPTCHA, 2FA, wrong password, custom SSO), let the student finish.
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
