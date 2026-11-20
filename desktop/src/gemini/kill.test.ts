// @vitest-environment node
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { killStale } from "./kill";

const NODE = "C:\\Program Files\\ai-calendar\\resources\\node\\node.exe";
const tmp: string[] = [];
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});
function pidFile(content?: string): string {
  const d = mkdtempSync(path.join(os.tmpdir(), "kill-stale-"));
  tmp.push(d);
  const f = path.join(d, "agent.pid");
  if (content !== undefined) writeFileSync(f, content);
  return f;
}

describe("killStale", () => {
  it("kills only when the pid's image path equals nodeExe, then deletes the pid file", () => {
    const killed: number[] = [];
    const f = pidFile("4242\n");
    const asked: number[] = [];
    const result = killStale(
      f,
      NODE,
      (pid) => {
        asked.push(pid);
        // Windows paths compare case-insensitively.
        return NODE.toUpperCase();
      },
      { kill: (pid) => killed.push(pid) },
    );
    expect(result).toBe(true);
    expect(asked).toEqual([4242]);
    expect(killed).toEqual([4242]);
    expect(existsSync(f)).toBe(false);
  });

  it("compares against nodeExe's real path, so a junction or 8.3 spelling still matches", () => {
    const killed: number[] = [];
    const spelled = "C:\\PROGRA~1\\AI-CAL~1\\resources\\node\\node.exe";
    const real = (p: string) => (p === spelled ? NODE : p);
    expect(
      killStale(pidFile("4242"), spelled, () => NODE.toLowerCase(), {
        kill: (pid) => killed.push(pid),
        realpath: real,
      }),
    ).toBe(true);
    expect(killed).toEqual([4242]);
  });

  it("does not kill a pid that now belongs to another program, and still deletes the file", () => {
    const killed: number[] = [];
    const f = pidFile("4242");
    expect(
      killStale(f, NODE, () => "C:\\Windows\\explorer.exe", {
        kill: (pid) => killed.push(pid),
      }),
    ).toBe(false);
    expect(killed).toEqual([]);
    expect(existsSync(f)).toBe(false);
  });

  it("does not kill a pid that no longer exists", () => {
    const killed: number[] = [];
    expect(
      killStale(pidFile("4242"), NODE, () => null, {
        kill: (pid) => killed.push(pid),
      }),
    ).toBe(false);
    expect(killed).toEqual([]);
  });

  it("a missing or unreadable pid file kills nothing", () => {
    const killed: number[] = [];
    const asked: number[] = [];
    const image = (pid: number) => {
      asked.push(pid);
      return NODE;
    };
    const kill = (pid: number) => killed.push(pid);
    expect(killStale(pidFile(), NODE, image, { kill })).toBe(false);
    expect(killStale(pidFile("not a pid"), NODE, image, { kill })).toBe(false);
    expect(killStale(pidFile("0"), NODE, image, { kill })).toBe(false);
    expect(killStale(pidFile("-5"), NODE, image, { kill })).toBe(false);
    expect(asked).toEqual([]);
    expect(killed).toEqual([]);
  });
});
