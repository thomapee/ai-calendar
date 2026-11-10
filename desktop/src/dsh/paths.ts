import path from "node:path";

/** Where the staged dsh, its Node and the overlay/seed/plugins folder live (electron-builder.yml). */
export type DshPaths = {
  nodeExe: string;
  dshRoot: string;
  /** The overlay, the home seed and the planner-gate and planner-ui plugins (`plugins/`). */
  configDir: string;
  /**
   * The gate's own code and config, protected like userData: one approved agent write here
   * would switch the gate off for every later boot. Packaged, all of `resources` (app.asar holds
   * the approval host).
   */
  codeDirs: string[];
};

export function dshPaths(opts: {
  packaged: boolean;
  resourcesPath: string;
  /** The `desktop` folder of the repo (dev only). */
  desktopDir: string;
}): DshPaths {
  const res = opts.resourcesPath;
  const p = opts.packaged
    ? {
        nodeExe: path.join(res, "node", "node.exe"),
        dshRoot: path.join(res, "dsh"),
        configDir: path.join(res, "dsh-config"),
      }
    : {
        nodeExe: path.join(opts.desktopDir, "build", "node", "node.exe"),
        dshRoot: path.join(opts.desktopDir, "build", "dsh"),
        configDir: path.join(opts.desktopDir, "resources", "dsh"),
      };
  return {
    ...p,
    codeDirs: [
      p.configDir,
      p.dshRoot,
      path.dirname(p.nodeExe),
      ...(opts.packaged ? [res] : []),
    ],
  };
}
