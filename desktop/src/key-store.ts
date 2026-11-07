import { app, safeStorage } from "electron";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export const KEY_UNAVAILABLE = "這台電腦無法安全儲存金鑰";

const keyFile = () => path.join(app.getPath("userData"), "deepseek-key.bin");

/** Reads the stored key; null when none is stored or it can no longer be decrypted. */
export async function load(): Promise<string | null> {
  let blob: Buffer;
  try {
    blob = await readFile(keyFile());
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    console.error("Could not read the stored API key file.");
    return null;
  }
  try {
    const { result, shouldReEncrypt } =
      await safeStorage.decryptStringAsync(blob);
    if (shouldReEncrypt) await save(result);
    return result;
  } catch {
    // Never log the error object: keep anything key-related out of the logs.
    console.error("Could not decrypt the stored API key.");
    return null;
  }
}

export async function save(key: string): Promise<void> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error(KEY_UNAVAILABLE);
  }
  const blob = await safeStorage.encryptStringAsync(key);
  const file = keyFile();
  const tmp = `${file}.tmp`;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(tmp, blob);
  await rename(tmp, file);
}

export async function clear(): Promise<void> {
  await rm(keyFile(), { force: true });
}
