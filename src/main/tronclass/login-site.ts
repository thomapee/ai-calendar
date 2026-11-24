const SECOND_LEVEL = new Set([
  "edu",
  "com",
  "org",
  "gov",
  "net",
  "idv",
  "ac",
  "co",
]);

/** The registrable domain by a small heuristic: `x.fju.edu.tw` → `fju.edu.tw`, `a.b.com` → `b.com`. */
function siteOf(host: string): string {
  const labels = host.toLowerCase().split(".");
  const tld = labels[labels.length - 1] ?? "";
  const second = labels[labels.length - 2] ?? "";
  const keep = /^[a-z]{2}$/.test(tld) && SECOND_LEVEL.has(second) ? 3 : 2;
  return labels.slice(-keep).join(".");
}

/**
 * Whether the login window may type the saved password into `pageUrl`: only https pages on the
 * school's own site (its SSO included) or on TronClass's own hosts.
 */
export function autoFillAllowed(pageUrl: string, baseUrl: string): boolean {
  try {
    const page = new URL(pageUrl);
    if (page.protocol !== "https:") return false;
    const host = page.hostname.toLowerCase();
    if (host.endsWith(".tronclass.com.tw")) return true;
    return siteOf(host) === siteOf(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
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
 * The school site's session cookies (no expiry), re-set to last `days` days so a sign-in survives
 * app restarts. Other sites' cookies and ones that already expire are left alone.
 */
export function persistentCopies(
  cookies: readonly StoredCookie[],
  baseUrl: string,
  nowMs: number,
  days = 30,
): CookieToSet[] {
  let site: string;
  try {
    site = siteOf(new URL(baseUrl).hostname);
  } catch {
    return [];
  }
  const expirationDate = Math.floor(nowMs / 1000) + days * 86_400;
  return cookies
    .filter((c) => c.session !== false && c.domain)
    .filter((c) => siteOf((c.domain ?? "").replace(/^\./, "")) === site)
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

/** Whether a 單一登入 link may be followed: an https page on the school's own site. */
export function ssoTargetAllowed(href: string, baseUrl: string): boolean {
  try {
    const u = new URL(href);
    return (
      u.protocol === "https:" &&
      siteOf(u.hostname) === siteOf(new URL(baseUrl).hostname)
    );
  } catch {
    return false;
  }
}
