// @vitest-environment jsdom
import {
  createElectronTransport,
  SIGN_IN_IN_SETTINGS,
  persistentCopies,
  probeWithFetch,
} from "./electron-session";

/** The few DOM parts used here (the main process is typed without the DOM). */
type Field = { name: string; value: string };
const { document, jsdom } = globalThis as unknown as {
  jsdom: { reconfigure(options: { url: string }): void };
  document: {
    body: { innerHTML: string };
    querySelector(selector: string): Field | null;
    addEventListener(
      type: "submit",
      listener: (e: {
        preventDefault(): void;
        target: { elements: Iterable<Field> };
      }) => void,
    ): void;
  };
};

const NCUE = "https://tronclass.ncue.edu.tw";
const KEYCLOAK =
  "https://identity.ncue.edu.tw/auth/realms/ncue/protocol/cas/login?service=x";
const BROKER =
  "https://identity.ncue.edu.tw/auth/realms/ncue/broker/oauth2-client/login?x=1";
const NAM = "https://nam.ncue.edu.tw/nidp/app/login?id=NCUE";

/** Keycloak's page: its own form with a CAPTCHA, and the link to the school's sign-in. */
const keycloak = (link: string) =>
  `<a class="sso-login-link" href="${link}">統一身份認證登入</a>
  <form action="#" method="post"><input id="username" name="username">
  <input id="password" name="password" type="password"><input id="captchaCode" name="captchaCode">
  <button type="submit">登入</button></form>`;

/** The school's NetIQ sign-in, which has no CAPTCHA. */
const NAM_FORM = `<form name="IDPLogin" action="#" method="post">
  <input id="Ecom_User_ID" name="Ecom_User_ID" type="text">
  <input id="Ecom_Password" name="Ecom_Password" type="password">
  <input type="submit" value="登　入"></form>`;

/** A fake Electron: the login window's page is this test's jsdom document. */
const fake = vi.hoisted(() => {
  const state = {
    url: "",
    signedIn: false,
    loaded: [] as string[],
    /** Where loading a URL takes the window. */
    load: (() => undefined) as (url: string) => void,
    /** What the school answers to a submitted form. */
    answer: (): void => undefined,
  };
  class BrowserWindow {
    destroyed = false;
    webContents = {
      setWindowOpenHandler: () => undefined,
      on: () => undefined,
      loadURL: (url: string) => {
        state.loaded.push(url);
        state.load(url);
        return Promise.resolve();
      },
      getURL: () => state.url,
      // Runs in the page like Electron does: an indirect eval sees only globals.
      executeJavaScript: (script: string) =>
        Promise.resolve((0, eval)(script) as unknown),
    };
    on = () => undefined;
    isDestroyed = () => this.destroyed;
    destroy = () => void (this.destroyed = true);
    isVisible = () => false;
    show = () => undefined;
    focus = () => undefined;
  }
  const session = {
    setPermissionRequestHandler: () => undefined,
    setPermissionCheckHandler: () => undefined,
    on: () => undefined,
    fetch: () =>
      Promise.resolve(
        state.signedIn
          ? new Response("{}", {
              headers: { "content-type": "application/json" },
            })
          : new Response("<form>login</form>", {
              headers: { "content-type": "text/html" },
            }),
      ),
    cookies: {
      get: () => Promise.resolve([]),
      set: () => Promise.resolve(),
      flushStore: () => Promise.resolve(),
    },
  };
  return { state, BrowserWindow, session };
});

vi.mock("electron", () => ({
  default: {
    BrowserWindow: fake.BrowserWindow,
    session: { fromPartition: () => fake.session },
  },
}));

/** Puts `html` at `url` in the window, as a navigation would. */
function show(url: string, html: string): void {
  jsdom.reconfigure({ url });
  fake.state.url = url;
  document.body.innerHTML = html;
}

const sent: Record<string, string>[] = [];
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const fields = Array.from(e.target.elements).filter((el) => el.name);
  sent.push(Object.fromEntries(fields.map((el) => [el.name, el.value])));
  fake.state.answer();
});

const PASSWORD = `p'"\</script>`;

beforeEach(() => {
  sent.length = 0;
  Object.assign(fake.state, {
    signedIn: false,
    loaded: [],
    answer: () => undefined,
    load: (url: string) => {
      if (url === `${NCUE}/login`) show(KEYCLOAK, keycloak(BROKER));
      if (url === BROKER) show(NAM, NAM_FORM);
    },
  });
});

const TIMED_OUT = "登入 TronClass 逾時，請再試一次";

function signIn(visible = false) {
  const onAutoFill = vi.fn();
  const login = createElectronTransport().login(
    { username: "s1234567", password: PASSWORD },
    { onAutoFill, show: visible },
  );
  return { login, onAutoFill };
}

/** Runs `login` to its end with the clock skipped past every wait. */
async function settle(login: Promise<unknown>): Promise<unknown> {
  vi.useFakeTimers();
  try {
    const done = login.then(
      () => null,
      (err: unknown) => err,
    );
    // Past the wait for the student, who never comes.
    await vi.advanceTimersByTimeAsync(300_000);
    return await done;
  } finally {
    vi.useRealTimers();
  }
}

test("follows the school's link past Keycloak's CAPTCHA, then fills and submits its sign-in", async () => {
  fake.state.answer = () => {
    fake.state.signedIn = true;
    fake.state.url = `${NCUE}/user/index`;
  };
  const { login, onAutoFill } = signIn();
  await expect(login).resolves.toBeUndefined();
  expect(fake.state.loaded).toEqual([`${NCUE}/login`, BROKER]);
  expect(sent).toEqual([{ Ecom_User_ID: "s1234567", Ecom_Password: PASSWORD }]);
  // Marked before the password left, cleared once it signed in.
  expect(onAutoFill.mock.calls).toEqual([[true], [false]]);
});

test("a password that does not sign in stays marked so it is not sent again", async () => {
  const { login, onAutoFill } = signIn(true);
  expect(await settle(login)).toHaveProperty("message", TIMED_OUT);
  expect(sent).toHaveLength(1);
  expect(onAutoFill.mock.calls).toEqual([[true]]);
});

test("signed in before the form was filled: the password is not marked as refused", async () => {
  fake.state.load = (url: string) => {
    if (url === `${NCUE}/login`) show(KEYCLOAK, keycloak(BROKER));
    // The school still knows the student: its page goes on by itself, with no form.
    if (url === BROKER) {
      show(NAM, "");
      setTimeout(() => {
        fake.state.signedIn = true;
        fake.state.url = `${NCUE}/user/index`;
      }, 100);
    }
  };
  const { login, onAutoFill } = signIn();
  await expect(login).resolves.toBeUndefined();
  expect(sent).toEqual([]);
  expect(onAutoFill.mock.calls.at(-1)).toEqual([false]);
});

test("a sign-in the student did not ask for opens no window and sends them to 設定", async () => {
  const { login } = signIn();
  expect(await settle(login)).toHaveProperty("message", SIGN_IN_IN_SETTINGS);
  expect(sent).toHaveLength(1);
});

test("the password goes to no page off the listed school's own route", async () => {
  const EVIL = "https://nam.ncue.edu.tw.evil.com/nidp/app/login";
  const routes: Record<string, () => void> = {
    // The link leads off Keycloak's host.
    link: () => show(KEYCLOAK, keycloak(EVIL)),
    // The window is on another host showing the same form.
    window: () => {
      show(NAM, NAM_FORM);
      fake.state.url = EVIL;
    },
    // The page itself has moved on to another host.
    page: () => {
      show(EVIL, NAM_FORM);
      fake.state.url = NAM;
    },
  };
  for (const route of Object.values(routes)) {
    fake.state.load = route;
    expect(await settle(signIn(true).login)).toHaveProperty(
      "message",
      TIMED_OUT,
    );
  }
  expect(fake.state.loaded).not.toContain(EVIL);
  expect(sent).toEqual([]);
  expect(document.querySelector("#Ecom_Password")?.value).toBe("");
});

/** A signed-in TronClass: only real endpoints answer; unknown ones are 404. */
function signedIn(url: string): Promise<Response> {
  const { pathname } = new URL(url);
  if (pathname === "/api/todos")
    return Promise.resolve(
      new Response(JSON.stringify({ todo_list: [] }), {
        headers: { "content-type": "application/json" },
      }),
    );
  return Promise.resolve(new Response("not found", { status: 404 }));
}

/** Signed out: every /api path ends on the school's HTML login page. */
function signedOut(): Promise<Response> {
  return Promise.resolve(
    new Response("<form>login</form>", {
      headers: { "content-type": "text/html" },
    }),
  );
}

test("a signed-in session is recognized from an endpoint TronClass really has", async () => {
  expect(await probeWithFetch(signedIn)).toBe(true);
});

test("a session that lands on the login page is signed out", async () => {
  expect(await probeWithFetch(signedOut)).toBe(false);
  expect(await probeWithFetch(signedOut, undefined, true)).toBe(false);
});

test("before a login window opens, a server that is down or out of reach is told, not taken as signed out", async () => {
  const down = () => Promise.resolve(new Response("", { status: 503 }));
  const offline = () => Promise.reject(new TypeError("fetch failed"));
  expect(await probeWithFetch(down)).toBe(false);
  await expect(probeWithFetch(down, undefined, true)).rejects.toThrow(
    "暫時有問題",
  );
  await expect(probeWithFetch(offline, undefined, true)).rejects.toThrow(
    "連不上",
  );
  const maintenance = () =>
    Promise.resolve(
      new Response("<h1>系統維護中</h1>", {
        headers: { "content-type": "text/html" },
      }),
    );
  await expect(probeWithFetch(maintenance, undefined, true)).rejects.toThrow(
    "正在維護",
  );
});

test("cookies sent to TronClass or its sign-in host get a 30-day expiry; others are left alone", () => {
  const now = 1_000_000_000_000;
  const out = persistentCopies(
    [
      {
        name: "session",
        value: "v1",
        domain: "tronclass.ncue.edu.tw",
        hostOnly: true,
        path: "/",
        secure: true,
        httpOnly: true,
        session: true,
        sameSite: "lax",
      },
      {
        name: "KEYCLOAK_SESSION",
        value: "v2",
        domain: ".identity.ncue.edu.tw",
        path: "/realms/x",
        secure: true,
        session: true,
        sameSite: "no_restriction",
      },
      { name: "kept", value: "v3", domain: "ncue.edu.tw", session: false },
      { name: "other", value: "v4", domain: "ntu.edu.tw", session: true },
    ],
    ["tronclass.ncue.edu.tw", "identity.ncue.edu.tw", "nam.ncue.edu.tw"],
    now,
  );
  const exp = now / 1000 + 30 * 86_400;
  expect(out).toEqual([
    {
      url: "https://tronclass.ncue.edu.tw/",
      name: "session",
      value: "v1",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      expirationDate: exp,
    },
    {
      url: "https://identity.ncue.edu.tw/realms/x",
      name: "KEYCLOAK_SESSION",
      value: "v2",
      domain: ".identity.ncue.edu.tw",
      path: "/realms/x",
      secure: true,
      httpOnly: undefined,
      sameSite: "no_restriction",
      expirationDate: exp,
    },
  ]);
});
