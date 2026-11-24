import { autoFillAllowed } from "./login-site";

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
