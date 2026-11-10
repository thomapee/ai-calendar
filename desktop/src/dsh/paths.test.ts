// @vitest-environment node
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dshPaths } from "./paths";

describe("dshPaths", () => {
  it("finds dsh, its Node and the config folder under resources when packaged", () => {
    const res =
      "C:\\Users\\X\\AppData\\Local\\Programs\\student-planner\\resources";
    const p = dshPaths({
      packaged: true,
      resourcesPath: res,
      desktopDir: "unused",
    });
    expect(p).toMatchObject({
      nodeExe: path.join(res, "node", "node.exe"),
      dshRoot: path.join(res, "dsh"),
      configDir: path.join(res, "dsh-config"),
    });
    expect(p.codeDirs).toEqual([
      path.join(res, "dsh-config"),
      path.join(res, "dsh"),
      path.join(res, "node"),
      res,
    ]);
  });

  it("finds them under desktop/ in dev, with the plugins inside the config folder", () => {
    const desktop = "C:\\repo\\desktop";
    const p = dshPaths({
      packaged: false,
      resourcesPath: "C:\\electron\\resources",
      desktopDir: desktop,
    });
    expect(p.configDir).toBe(path.join(desktop, "resources", "dsh"));
    expect(p.codeDirs).toEqual([
      path.join(desktop, "resources", "dsh"),
      path.join(desktop, "build", "dsh"),
      path.join(desktop, "build", "node"),
    ]);
    for (const plugin of ["planner-gate", "planner-ui"])
      expect(
        path
          .join(p.configDir, "plugins", plugin)
          .startsWith(p.codeDirs[0]! + path.sep),
      ).toBe(true);
  });
});
