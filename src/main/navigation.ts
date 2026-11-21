/** The part of Electron's WebContents that lockNavigation needs. */
export type NavigableContents = {
  on(
    event: "will-navigate",
    fn: (e: { preventDefault: () => void }) => void,
  ): unknown;
  setWindowOpenHandler(fn: () => { action: "deny" }): void;
};

/**
 * Keeps the window on the app: a file dropped on it or a link clicked in it would otherwise
 * replace the app's page until a restart.
 */
export function lockNavigation(contents: NavigableContents): void {
  contents.on("will-navigate", (e) => e.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
}
