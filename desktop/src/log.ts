import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { format } from "node:util";

/** A log over this size at startup is moved to `main.log.1`. */
export const LOG_MAX_BYTES = 5 * 1024 * 1024;

export function logFile(userData: string): string {
  return path.join(userData, "logs", "main.log");
}

export function shouldRotate(size: number | null): boolean {
  return size !== null && size > LOG_MAX_BYTES;
}

/** One log line: an ISO timestamp, the text with every secret redacted, a newline. */
export function formatLine(
  text: string,
  now: Date,
  secrets: Iterable<string>,
): string {
  let safe = text;
  for (const secret of secrets) {
    if (secret) safe = safe.replaceAll(secret, "[redacted]");
  }
  return `${now.toISOString()} ${safe}\n`;
}

/** The sentence the error dialogs add so a trial student knows what to send. */
export function logFolderHint(folder: string): string {
  return `如果 AI日曆還是無法啟動，請把「${folder}」資料夾裡的 main.log 傳給我。`;
}

export type Log = {
  /** Redacts this value from every later line (the key, the launch token). */
  addSecret(secret: string): void;
  write(text: string): void;
};

/**
 * Opens the append-only diagnostics log, rotating an oversized one first. Logging never throws:
 * a log that cannot be written must not stop the app.
 */
export function createLog(
  file: string,
  now: () => Date = () => new Date(),
): Log {
  const secrets = new Set<string>();
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    let size: number | null = null;
    try {
      size = statSync(file).size;
    } catch {
      // no log yet
    }
    if (shouldRotate(size)) renameSync(file, `${file}.1`);
  } catch {
    // keep going; writes below fail quietly too
  }
  return {
    addSecret(secret) {
      if (secret) secrets.add(secret);
    },
    write(text) {
      try {
        appendFileSync(file, formatLine(text, now(), secrets));
      } catch {
        // ignore
      }
    },
  };
}

type ConsoleLike = Pick<Console, "log" | "info" | "warn" | "error">;

/** Makes the main process's console calls also land in the log, prefixed `[main]`. */
export function captureConsole(log: Log, target: ConsoleLike = console): void {
  for (const level of ["log", "info", "warn", "error"] as const) {
    const original = target[level].bind(target);
    target[level] = (...args: unknown[]) => {
      original(...args);
      log.write(`[main] ${format(...args)}`);
    };
  }
}
