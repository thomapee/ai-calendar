// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://identity.ncue.edu.tw/auth/realms/ncue/protocol/cas/login"}
import {
  createElectronTransport,
  NEEDS_STUDENT,
  probeWithFetch,
} from "./electron-session";

/** The few DOM parts used here (the main process is typed without the DOM). */
type Field = { name: string; value: string };
const { document, location, HTMLElement } = globalThis as unknown as {
  location: { href: string };
  HTMLElement: { prototype: object };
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

const BASE = "https://tronclass.school.edu.tw";
const NCUE = "https://tronclass.ncue.edu.tw";
const SIGN_IN = location.href;

/** NCUE's sign-in form as seen on the real page: account, password and a visible CAPTCHA box. */
const FORM = `<form id="kc-form-login" action="#" method="post">
  <input id="username" name="username"><input id="password" name="password" type="password">
  <input id="captchaCode" name="captchaCode"><img class="captcha-image" alt="">
  <input id="captcha-key" name="captchaKey" type="hidden" value="k">
  <input id="request_error_message" type="hidden" value="">
  <button type="submit">登入</button></form>`;

/** A fake Electron: the login window's page is this test's jsdom document. */
const fake = vi.hoisted(() => {
  const state = {
    url: "",
    signedIn: false,
    scripts: [] as string[],
    /** What the school answers to a submitted form. */
    answer: (): void => undefined,
  };
  class BrowserWindow {
    destroyed = false;
    webContents = {
      setWindowOpenHandler: () => undefined,
      on: () => undefined,
      loadURL: () => Promise.resolve(),
      getURL: () => state.url,
      executeJavaScript: (script: string) => {
        state.scripts.push(script);
        // Runs in the page like Electron does: an indirect eval sees only globals.
        return Promise.resolve((0, eval)(script) as unknown);
      },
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

// jsdom has no layout, so no innerText; the page's text stands in for it.
if (!("innerText" in HTMLElement.prototype))
  Object.defineProperty(HTMLElement.prototype, "innerText", {
    get(this: { textContent: string | null }) {
      return this.textContent;
    },
  });

const sent: Record<string, string>[] = [];
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const fields = Array.from(e.target.elements).filter((el) => el.name);
  sent.push(Object.fromEntries(fields.map((el) => [el.name, el.value])));
  fake.state.answer();
});

/** The school shows its sign-in form again, with `error`. */
const formAgain = (error: string) => () => {
  document.body.innerHTML = `<div class="alert-error"><span class="kc-feedback-text">${error}</span></div>${FORM}`;
};

const PASSWORD = `p'"\\</script>`;

beforeEach(() => {
  document.body.innerHTML = FORM;
  sent.length = 0;
  Object.assign(fake.state, { url: SIGN_IN, signedIn: false, scripts: [] });
});

function signIn(baseUrl: string) {
  const onAutoFillFailed = vi.fn();
  const login = createElectronTransport().login(
    { baseUrl, username: "s1234567", password: PASSWORD },
    { silent: true, onAutoFillFailed },
  );
  return { login, onAutoFillFailed };
}

test("fills the account and submits even with the CAPTCHA box showing", async () => {
  fake.state.answer = () => {
    fake.state.signedIn = true;
    fake.state.url = `${NCUE}/user/index`;
  };
  const { login, onAutoFillFailed } = signIn(NCUE);
  await expect(login).resolves.not.toBeNull();
  expect(sent).toEqual([
    {
      username: "s1234567",
      password: PASSWORD,
      captchaCode: "",
      captchaKey: "k",
    },
  ]);
  expect(onAutoFillFailed).not.toHaveBeenCalled();
});

test("a CAPTCHA the school asks for goes to the student, the password still trusted", async () => {
  fake.state.answer = formAgain("驗證碼錯誤，請重新輸入");
  const { login, onAutoFillFailed } = signIn(NCUE);
  await expect(login).rejects.toThrow(NEEDS_STUDENT);
  expect(sent).toHaveLength(1);
  expect(onAutoFillFailed).not.toHaveBeenCalled();
  expect(document.querySelector("#password")?.value).toBe(PASSWORD);
});

test("a refused password is marked so it is not sent again", async () => {
  fake.state.answer = formAgain("無效的使用者名稱或密碼。");
  const { login, onAutoFillFailed } = signIn(NCUE);
  await expect(login).rejects.toThrow(NEEDS_STUDENT);
  expect(sent).toHaveLength(1);
  expect(onAutoFillFailed).toHaveBeenCalledOnce();
});

test("the password goes to no page but the listed school's own sign-in host", async () => {
  // An unlisted school, even one sending the window to a known sign-in page.
  await expect(signIn("https://tronclass.other.edu.tw").login).rejects.toThrow(
    NEEDS_STUDENT,
  );
  // A listed school whose window ends up on another host.
  vi.useFakeTimers();
  try {
    fake.state.url = "https://identity.ncue.edu.tw.evil.com/login";
    const { login } = signIn(NCUE);
    const done = expect(login).rejects.toThrow(NEEDS_STUDENT);
    await vi.advanceTimersByTimeAsync(20_000);
    await done;
  } finally {
    vi.useRealTimers();
  }
  expect(sent).toEqual([]);
  expect(fake.state.scripts.filter((s) => s.includes("s1234567"))).toEqual([]);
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
  expect(await probeWithFetch(signedIn, BASE)).not.toBeNull();
});

test("a session that lands on the login page is signed out", async () => {
  expect(await probeWithFetch(signedOut, BASE)).toBeNull();
});
