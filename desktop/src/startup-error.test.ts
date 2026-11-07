// @vitest-environment node
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { startupErrorUrl } from "./startup-error";

describe("startupErrorUrl", () => {
  it("encodes Windows paths with CJK user names losslessly", () => {
    const info = {
      dbPath: String.raw`C:\Users\王小明\AppData\Roaming\planner.db`,
      backupPath: String.raw`C:\Users\王小明\AppData\Roaming\planner.db.bak-1`,
      message: 'SQLITE_ERROR: near "x"&y=1#z',
    };
    const url = new URL(
      startupErrorUrl(String.raw`C:\app\static\startup-error.html`, info),
    );
    expect(url.protocol).toBe("file:");
    expect(url.pathname).toBe("/C:/app/static/startup-error.html");
    expect(url.searchParams.get("db")).toBe(info.dbPath);
    expect(url.searchParams.get("backup")).toBe(info.backupPath);
    expect(url.searchParams.get("message")).toBe(info.message);
  });

  it("keeps % and # in the page path", () => {
    const htmlPath = String.raw`C:\Users\王小明\50%#1\static\startup-error.html`;
    const url = new URL(
      startupErrorUrl(htmlPath, {
        dbPath: "d",
        backupPath: null,
        message: "m",
      }),
    );
    expect(fileURLToPath(url)).toBe(htmlPath);
    expect(url.searchParams.get("db")).toBe("d");
  });

  it("omits the backup parameter when there is none", () => {
    const url = new URL(
      startupErrorUrl("/a/b.html", {
        dbPath: "d",
        backupPath: null,
        message: "m",
      }),
    );
    expect(url.searchParams.has("backup")).toBe(false);
  });
});
