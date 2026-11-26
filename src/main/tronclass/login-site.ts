import { NCUE_TRONCLASS } from "./ncue";

/**
 * A school's fixed route to signing in: the only pages the login window acts on, and the only
 * page the saved password is ever typed into.
 */
export type TronClassLogin = {
  /** A page on the way whose `link` (followed only within `host`) leads to the sign-in page. */
  entry?: { host: string; link: string };
  /** The sign-in page's host; the password is filled only on `https://<host>`. */
  host: string;
  /** CSS selectors of the account and password fields. */
  username: string;
  password: string;
};

/**
 * NCUE's sign-in. Keycloak's own form asks for a CAPTCHA; its 統一身份認證登入 link leads to the
 * school's NetIQ sign-in, which does not.
 */
const NCUE_LOGIN: TronClassLogin = {
  entry: { host: "identity.ncue.edu.tw", link: "a.sso-login-link" },
  host: "nam.ncue.edu.tw",
  username: "#Ecom_User_ID",
  password: "#Ecom_Password",
};

/** The sign-in for a saved TronClass `baseUrl`: NCUE's, or null for an account saved elsewhere. */
export function schoolLogin(baseUrl: string): TronClassLogin | null {
  return baseUrl === NCUE_TRONCLASS ? NCUE_LOGIN : null;
}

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
