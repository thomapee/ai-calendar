/** True only when `url` shares the exact origin of the app server. */
export function isAllowedNavigation(url: string, appOrigin: string): boolean {
  try {
    const app = new URL(appOrigin);
    if (app.protocol !== "http:" && app.protocol !== "https:") return false;
    return new URL(url).origin === app.origin;
  } catch {
    return false;
  }
}

/** The URL to hand to the OS browser, or null unless it is http(s). */
export function externalLinkTarget(url: string): string | null {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
