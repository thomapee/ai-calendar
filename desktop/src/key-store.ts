import { app, safeStorage } from "electron";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export const KEY_UNAVAILABLE = "這台電腦無法安全儲存金鑰";

const keyFile = () => path.join(app.getPath("userData"), "gemini-key.bin");
/** Where the DeepSeek key lived before the switch to Gemini (ADR 0001). */
const oldKeyFile = () => path.join(app.getPath("userData"), "deepseek-key.bin");

/** Best effort: a DeepSeek key is useless now, so the student sees 尚未設定 and sets a Gemini key. */
async function removeOldKey(): Promise<void> {
  try {
    await rm(oldKeyFile());
    console.error("Removed the old DeepSeek key file.");
  } catch {
    // Usually ENOENT: nothing to remove.
  }
}

/** Reads the stored Gemini key; null when none is stored or it can no longer be decrypted. */
export async function load(): Promise<string | null> {
  await removeOldKey();
  let blob: Buffer;
  try {
    blob = await readFile(keyFile());
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    console.error("Could not read the stored API key file.");
    return null;
  }
  let decrypted: { result: string; shouldReEncrypt: boolean };
  try {
    decrypted = await safeStorage.decryptStringAsync(blob);
  } catch {
    // Never log the error object: keep anything key-related out of the logs.
    console.error("Could not decrypt the stored API key.");
    return null;
  }
  if (decrypted.shouldReEncrypt) {
    // Best effort: the key is usable even if refreshing its encryption fails.
    try {
      await save(decrypted.result);
    } catch {
      console.error("Could not re-encrypt the stored API key.");
    }
  }
  return decrypted.result;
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
