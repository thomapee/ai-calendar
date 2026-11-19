// @vitest-environment node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  captureConsole,
  createLog,
  formatLine,
  LOG_MAX_BYTES,
  logFile,
  logFolderHint,
  shouldRotate,
} from "./log";

const NOW = new Date("2026-11-07T03:04:05.678Z");

describe("logFile", () => {
  it("lives in a logs folder under userData", () => {
    expect(logFile(path.join("C:", "u", "AI日曆"))).toBe(
      path.join("C:", "u", "AI日曆", "logs", "main.log"),
    );
  });
});

describe("shouldRotate", () => {
  it("rotates only a file over 5 MB", () => {
    expect(LOG_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(shouldRotate(null)).toBe(false);
    expect(shouldRotate(LOG_MAX_BYTES)).toBe(false);
    expect(shouldRotate(LOG_MAX_BYTES + 1)).toBe(true);
  });
});

describe("formatLine", () => {
  it("prefixes an ISO timestamp and ends with a newline", () => {
    expect(formatLine("[main] hello", NOW, [])).toBe(
      "2026-11-07T03:04:05.678Z [main] hello\n",
    );
  });

  it("redacts every occurrence of each secret", () => {
    const token = "tok-0123456789";
    const key = "sk-abcdef0123456789";
    const line = formatLine(`a ${token} b ${key} c ${token}`, NOW, [
      token,
      key,
      "",
    ]);
    expect(line).not.toContain(token);
    expect(line).not.toContain(key);
    expect(line).toBe(
      "2026-11-07T03:04:05.678Z a [redacted] b [redacted] c [redacted]\n",
    );
  });
});

describe("logFolderHint", () => {
  it("names the folder and the file to send", () => {
    expect(
      logFolderHint(String.raw`C:\Users\王小明\AppData\Roaming\AI日曆\logs`),
    ).toBe(
      String.raw`如果 AI日曆還是無法啟動，請把「C:\Users\王小明\AppData\Roaming\AI日曆\logs」資料夾裡的 main.log 傳給我。`,
    );
  });
});

describe("createLog", () => {
  const dir = () => mkdtempSync(path.join(tmpdir(), "planner-log-"));

  it("creates the folder and appends lines without the registered secrets", () => {
    const file = path.join(dir(), "中文 使用者", "logs", "main.log");
    const log = createLog(file, () => NOW);
    log.addSecret("sk-secret-key-0123");
    log.write("[main] one sk-secret-key-0123");
    log.write("[server] two");
    expect(readFileSync(file, "utf8")).toBe(
      "2026-11-07T03:04:05.678Z [main] one [redacted]\n" +
        "2026-11-07T03:04:05.678Z [server] two\n",
    );
    createLog(file, () => NOW).write("three");
    expect(readFileSync(file, "utf8")).toContain("one [redacted]");
  });

  it("moves a log over 5 MB to main.log.1, replacing the previous one", () => {
    const logs = path.join(dir(), "logs");
    mkdirSync(logs);
    const file = path.join(logs, "main.log");
    writeFileSync(file, Buffer.alloc(LOG_MAX_BYTES + 1, 0x61));
    writeFileSync(`${file}.1`, "older");
    createLog(file, () => NOW).write("fresh");
    expect(readFileSync(file, "utf8")).toBe("2026-11-07T03:04:05.678Z fresh\n");
    expect(readFileSync(`${file}.1`).length).toBe(LOG_MAX_BYTES + 1);
  });

  it("keeps a log of 5 MB or less", () => {
    const logs = path.join(dir(), "logs");
    mkdirSync(logs);
    const file = path.join(logs, "main.log");
    writeFileSync(file, "old\n");
    createLog(file, () => NOW).write("new");
    expect(readFileSync(file, "utf8")).toBe(
      "old\n2026-11-07T03:04:05.678Z new\n",
    );
    expect(existsSync(`${file}.1`)).toBe(false);
  });
});

describe("captureConsole", () => {
  it("still prints and also writes each call to the log as [main]", () => {
    const printed: unknown[][] = [];
    const target = {
      log: (...a: unknown[]) => printed.push(a),
      info: (...a: unknown[]) => printed.push(a),
      warn: (...a: unknown[]) => printed.push(a),
      error: (...a: unknown[]) => printed.push(a),
    };
    const written: string[] = [];
    captureConsole(
      { addSecret: () => {}, write: (t) => written.push(t) },
      target,
    );
    target.error("Server exited (code %d)", 1);
    target.info("ready");
    expect(printed).toEqual([["Server exited (code %d)", 1], ["ready"]]);
    expect(written).toEqual(["[main] Server exited (code 1)", "[main] ready"]);
  });
});
