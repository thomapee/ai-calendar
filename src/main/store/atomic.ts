import { rename, rm, writeFile } from "node:fs/promises";

/** The file operations `writeAtomic` uses; replaced in tests. */
export type AtomicOps = {
  writeFile: (file: string, text: string) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  rm: (file: string) => Promise<void>;
  wait: (ms: number) => Promise<void>;
};

const REAL: AtomicOps = {
  // Flushed to the disk before the rename, so a power cut cannot leave the new name on no data.
  writeFile: (file, text) =>
    writeFile(file, text, { encoding: "utf8", flush: true }),
  rename,
  rm: (file) => rm(file, { force: true }),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** What Windows answers while an antivirus scan or an indexer briefly holds the file. */
const RETRYABLE = new Set(["EPERM", "EBUSY", "EACCES"]);
const ATTEMPTS = 5;
const DELAY_MS = 50;

/**
 * Writes `text` to `file` through a uniquely named temp file, so a crash never leaves half a
 * file. A rename Windows briefly refuses is retried; on failure the temp file is removed.
 */
export async function writeAtomic(
  file: string,
  text: string,
  ops: AtomicOps = REAL,
): Promise<void> {
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await ops.writeFile(tmp, text);
    for (let attempt = 1; ; attempt++) {
      try {
        await ops.rename(tmp, file);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? "";
        if (!RETRYABLE.has(code) || attempt >= ATTEMPTS) throw err;
        await ops.wait(DELAY_MS * attempt);
      }
    }
  } catch (err) {
    await ops.rm(tmp).catch(() => undefined);
    throw err;
  }
}
