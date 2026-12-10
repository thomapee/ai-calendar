import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import type { UpdateCheck, UpdateProgress } from "../shared/update";
import { ActionError } from "./actions";

/**
 * Where the newest release is described: electron-builder's latest.yml, attached to each GitHub
 * release. Read from the release's download link, not GitHub's API, which allows 60 calls an hour
 * per address, and a school shares one.
 */
export const RELEASES = "https://github.com/thomapee/ai-calendar/releases";

/** What latest.yml says of a release: its version, installer file, SHA-512 and size. */
export type Release = {
  version: string;
  file: string;
  sha512: string;
  size: number;
};

/** The fields of latest.yml this needs; null when one is missing. */
export function parseLatest(yml: string): Release | null {
  const top = (key: string) =>
    new RegExp(`^${key}:\\s*'?([^'\\r\\n]+?)'?\\s*$`, "m").exec(yml)?.[1];
  const version = top("version");
  const file = top("path");
  const sha512 = top("sha512");
  const size = Number(/^\s+size:\s*(\d+)\s*$/m.exec(yml)?.[1]);
  if (!version || !file || !sha512 || !Number.isFinite(size)) return null;
  // The file name goes into a URL and a path: nothing but a plain installer name.
  if (!/^[\w.-]+\.exe$/.test(file)) return null;
  return { version, file, sha512, size };
}

/** Whether version `a` comes after `b` (x.y.z; anything after a "-" is ignored). */
export function isNewer(a: string, b: string): boolean {
  const parts = (v: string) =>
    v
      .split("-")[0]!
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

export type UpdaterDeps = {
  /** The app's version. */
  version: string;
  /** Where the installer is downloaded to; emptied before each download. */
  dir: string;
  /**
   * Runs the downloaded installer, which updates and reopens the app, and quits this one; rejects
   * when the installer cannot be started.
   */
  install: (installer: string) => Promise<void>;
  onProgress: (progress: UpdateProgress) => void;
  /** Electron's net.fetch in the app, which goes through the system's proxy. */
  fetch?: (url: string) => Promise<Response>;
};

const FAILED = "無法連線到 GitHub，請確認網路後再試一次";

/** 檢查更新 and 更新, from the student's clicks in 設定. */
export function createUpdater(deps: UpdaterDeps) {
  const get = deps.fetch ?? fetch;
  let busy = false;

  async function latest(): Promise<Release> {
    let res: Response;
    try {
      res = await get(`${RELEASES}/latest/download/latest.yml`);
    } catch {
      throw new ActionError(FAILED);
    }
    const release = res.ok ? parseLatest(await res.text()) : null;
    if (!release) throw new ActionError("找不到最新版的資訊，請稍後再試");
    return release;
  }

  /** Downloads the installer to `deps.dir`, checking its size and SHA-512. */
  async function download(release: Release): Promise<string> {
    let res: Response;
    try {
      res = await get(
        `${RELEASES}/download/v${release.version}/${release.file}`,
      );
    } catch {
      throw new ActionError(FAILED);
    }
    if (!res.ok || !res.body) throw new ActionError("無法下載新版，請稍後再試");
    await rm(deps.dir, { recursive: true, force: true });
    await mkdir(deps.dir, { recursive: true });
    const file = path.join(deps.dir, release.file);
    const hash = createHash("sha512");
    let received = 0;
    let shown = -1;
    // Counted and hashed on the way to the file; more than latest.yml gave stops at once.
    async function* checked(body: AsyncIterable<Uint8Array>) {
      for await (const chunk of body) {
        received += chunk.length;
        if (received > release.size) throw new Error("larger than latest.yml");
        hash.update(chunk);
        // One event a percent, not one a chunk: an installer of 180 MB comes in thousands.
        const percent = Math.floor((received / release.size) * 100);
        if (percent !== shown) {
          shown = percent;
          deps.onProgress({ received, total: release.size });
        }
        yield chunk;
      }
    }
    try {
      await pipeline(
        res.body as unknown as AsyncIterable<Uint8Array>,
        checked,
        createWriteStream(file),
      );
    } catch {
      // A full disk or a file held by an antivirus fails here too, and the app stays up.
      await rm(file, { force: true });
      throw new ActionError(
        received > release.size
          ? "下載的檔案不完整，請再試一次"
          : "下載中斷，請再試一次",
      );
    }
    if (received !== release.size || hash.digest("base64") !== release.sha512) {
      await rm(file, { force: true });
      throw new ActionError("下載的檔案不完整，請再試一次");
    }
    return file;
  }

  return {
    /** The app's version and, when there is a newer one, its version. */
    async check(): Promise<UpdateCheck> {
      const release = await latest();
      return {
        current: deps.version,
        latest: isNewer(release.version, deps.version) ? release.version : null,
      };
    },

    /** Downloads the newest version and installs it; the app then closes and reopens. */
    async update(): Promise<void> {
      if (busy) throw new ActionError("正在更新");
      busy = true;
      try {
        const release = await latest();
        if (!isNewer(release.version, deps.version))
          throw new ActionError("已是最新版");
        const installer = await download(release);
        try {
          await deps.install(installer);
        } catch {
          throw new ActionError("無法執行新版安裝檔，請再試一次");
        }
      } finally {
        busy = false;
      }
    },
  };
}

export type Updater = ReturnType<typeof createUpdater>;
