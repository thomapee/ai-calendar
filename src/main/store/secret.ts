import { readFile, rm } from "node:fs/promises";
import { writeAtomic } from "./atomic";

/** Electron `safeStorage` in the app; a reversible fake in tests. */
export type Cipher = {
  available(): Promise<boolean>;
  encrypt(text: string): Promise<Buffer>;
  decrypt(data: Buffer): Promise<string>;
};

type Fields = Record<string, unknown>;

/**
 * A small JSON file holding secrets: `seal` encrypts a value to base64 for it and `open` reads one
 * back (null when it cannot). Writes run one at a time, so a read-change-write is never mixed
 * with another.
 */
export function secretFile(file: string, cipher: Cipher) {
  let queue: Promise<unknown> = Promise.resolve();

  return {
    available: () => cipher.available(),

    /**
     * The file's fields; none when it is missing or not a JSON object. Any other read error
     * (a lock held by antivirus, say) throws, so a write built on it never replaces the file.
     */
    async read(): Promise<Fields> {
      let text: string;
      try {
        text = await readFile(file, "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
        throw err;
      }
      try {
        const parsed: unknown = JSON.parse(text);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Fields)
          : {};
      } catch {
        return {};
      }
    },

    /** Runs `fn` after every earlier write; it returns the new fields, or null to delete the file. */
    write(fn: () => Fields | null | Promise<Fields | null>): Promise<void> {
      const next = queue
        .then(fn, fn)
        .then((fields) =>
          fields
            ? writeAtomic(file, JSON.stringify(fields))
            : rm(file, { force: true }),
        );
      queue = next.catch(() => undefined);
      return next;
    },

    seal: async (text: string): Promise<string> =>
      (await cipher.encrypt(text)).toString("base64"),

    async open(sealed: unknown): Promise<string | null> {
      if (typeof sealed !== "string" || !sealed || !(await cipher.available()))
        return null;
      try {
        return (await cipher.decrypt(Buffer.from(sealed, "base64"))) || null;
      } catch {
        return null;
      }
    },
  };
}
