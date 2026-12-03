import { execFile } from "node:child_process";
import path from "node:path";
import { ActionError } from "../actions";

export const NO_RECYCLE_BIN =
  "這個磁碟沒有資源回收筒，刪了就救不回來，請自己在檔案總管處理";

/** A drive's type as .NET names it: Fixed, Removable, Network, CDRom, Ram or Unknown. */
export type DriveType = (root: string) => Promise<string>;

/** The type of the drive at `root` (`E:\`), asked of Windows PowerShell. */
export const windowsDriveType: DriveType = (root) =>
  new Promise((resolve) => {
    execFile(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[System.IO.DriveInfo]::new($env:AIC_DRIVE).DriveType.ToString()",
      ],
      { env: { ...process.env, AIC_DRIVE: root }, windowsHide: true },
      (err, stdout) => resolve(err ? "Unknown" : stdout.trim()),
    );
  });

/**
 * `trashItem` for fixed drives only: Windows deletes for good what goes to the Recycle Bin of a
 * USB stick or a network drive, which have none, so there it refuses instead. A drive's type is
 * asked once.
 */
export function recycleOnly(
  trashItem: (fullPath: string) => Promise<void>,
  driveType: DriveType = windowsDriveType,
): (fullPath: string) => Promise<void> {
  const types = new Map<string, Promise<string>>();
  return async (fullPath) => {
    const root = path.parse(path.resolve(fullPath)).root.toUpperCase();
    let type = types.get(root);
    if (!type) {
      type = driveType(root);
      types.set(root, type);
    }
    if ((await type) !== "Fixed") throw new ActionError(NO_RECYCLE_BIN);
    await trashItem(fullPath);
  };
}
