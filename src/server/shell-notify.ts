export type ShellMessage = { type: "mcp-tools-listed" };

/**
 * Tells the desktop shell (the Electron main process) about a server event over the utility
 * process's parent port. A no-op outside the shell, e.g. under `next dev`.
 */
export function notifyShell(msg: ShellMessage): void {
  const port = (
    process as { parentPort?: { postMessage(m: ShellMessage): void } }
  ).parentPort;
  port?.postMessage(msg);
}
