import {
  TRONCLASS_SCHOOLS,
  type TronClassLogin,
} from "../../shared/tronclass-schools";

/** The sign-in config of a listed school's TronClass `baseUrl`; null for any other URL. */
export function schoolLogin(baseUrl: string): TronClassLogin | null {
  return TRONCLASS_SCHOOLS.find((s) => s.url === baseUrl)?.login ?? null;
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
