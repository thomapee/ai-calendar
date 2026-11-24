import {
  autoFillAllowed,
  persistentCopies,
  ssoTargetAllowed,
} from "./login-site";

const base = "https://elearn2.fju.edu.tw";

test("auto-fill runs only on https pages of the school's site or TronClass", () => {
  expect(autoFillAllowed("https://elearn2.fju.edu.tw/login", base)).toBe(true);
  expect(autoFillAllowed("https://sso.fju.edu.tw/cas/login?x=1", base)).toBe(
    true,
  );
  expect(autoFillAllowed("https://identity.tronclass.com.tw/auth", base)).toBe(
    true,
  );
  expect(autoFillAllowed("https://evil.com/login", base)).toBe(false);
  expect(autoFillAllowed("https://ntu.edu.tw/login", base)).toBe(false);
  expect(autoFillAllowed("http://sso.fju.edu.tw/login", base)).toBe(false);
  expect(autoFillAllowed("https://faketronclass.com.tw/", base)).toBe(false);
  expect(autoFillAllowed("about:blank", base)).toBe(false);
  expect(
    autoFillAllowed("https://a.school.com/", "https://lms.school.com"),
  ).toBe(true);
});

test("the school's session cookies get a 30-day expiry; others are left alone", () => {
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
    "https://tronclass.ncue.edu.tw",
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

test("the SSO link is followed only to https pages of the school's site", () => {
  const b = "https://tronclass.ncue.edu.tw";
  expect(ssoTargetAllowed("https://nam.ncue.edu.tw/nidp/app/login?x", b)).toBe(
    true,
  );
  expect(
    ssoTargetAllowed(
      "https://identity.ncue.edu.tw/auth/realms/ncue/broker/oauth2-client/login",
      b,
    ),
  ).toBe(true);
  expect(ssoTargetAllowed("http://nam.ncue.edu.tw/", b)).toBe(false);
  expect(ssoTargetAllowed("https://evil.com/", b)).toBe(false);
  expect(ssoTargetAllowed("javascript:alert(1)", b)).toBe(false);
});
