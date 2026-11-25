import { persistentCopies, schoolLogin } from "./login-site";

test("only a listed school has a sign-in page to auto-fill", () => {
  expect(schoolLogin("https://tronclass.ncue.edu.tw")?.host).toBe(
    "nam.ncue.edu.tw",
  );
  expect(schoolLogin("https://elearn2.fju.edu.tw")).toBeNull();
  expect(schoolLogin("https://tronclass.ncue.edu.tw.evil.com")).toBeNull();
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
