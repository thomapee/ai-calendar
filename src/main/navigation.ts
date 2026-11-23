/** The part of Electron's WebContents that lockNavigation needs. */
export type NavigableContents = {
  on(
    event: "will-navigate",
    fn: (e: { preventDefault: () => void }) => void,
  ): unknown;
  setWindowOpenHandler(
    fn: (details: { url: string }) => { action: "deny" },
  ): void;
};

function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Keeps the window on the app: a file dropped on it or a link clicked in it would otherwise
 * replace the app's page until a restart. A link to a web page opens in the default browser
 * instead; every other scheme does nothing.
 */
export function lockNavigation(
  contents: NavigableContents,
  openExternal: (url: string) => void | Promise<void>,
): void {
  contents.on("will-navigate", (e) => e.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url))
      // A missing browser must not become an unhandled rejection in the main process.
      void Promise.resolve(openExternal(url)).catch((error: unknown) =>
        console.error("Could not open a link in the browser:", error),
      );
    return { action: "deny" };
  });
}
