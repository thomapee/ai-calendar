export type StartupErrorInfo = {
  dbPath: string;
  backupPath: string | null;
  message: string;
};

/** A `file:` URL for the static error page, carrying the details in its query string. */
export function startupErrorUrl(
  htmlPath: string,
  info: StartupErrorInfo,
): string {
  const url = new URL("file:///");
  url.pathname = htmlPath.replaceAll("\\", "/").replace(/^\/?/, "/");
  url.searchParams.set("db", info.dbPath);
  if (info.backupPath !== null) url.searchParams.set("backup", info.backupPath);
  url.searchParams.set("message", info.message);
  return url.href;
}
