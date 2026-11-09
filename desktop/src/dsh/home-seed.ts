import fs from "node:fs";
import path from "node:path";

/**
 * dsh's current welcome-notice version (dsh-client-ui-settings-models WELCOME_NOTICE_VERSION),
 * also written by the home seed. Check it on every dsh upgrade (INTERNALS.md).
 */
export const WELCOME_NOTICE_VERSION = "2026-09-28.1";

/** Where dsh keeps the web profile's own patch; ConfigEditor writes the student's settings here. */
export function homeSeedPath(dshHome: string): string {
  return path.join(dshHome, "profiles", "web", "cordis.patch.yml");
}

/**
 * Seeds the dsh home with the permission presets and welcome-notice version, once.
 * The file is the student's after that (their default-preset choice lands in it), so an
 * existing file is never touched, not even an empty one.
 */
export function ensureHomeSeed(
  dshHome: string,
  seedText: string,
): "written" | "kept" {
  const file = homeSeedPath(dshHome);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    // "wx" fails if the file exists: no check-then-write race.
    fs.writeFileSync(file, seedText, { flag: "wx" });
    return "written";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return "kept";
    throw error;
  }
}
