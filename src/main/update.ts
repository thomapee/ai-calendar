import { createHash, type Hash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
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
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /** How long the download may go without data before it is taken up again (tests). */
  stallMs?: number;
  /** The wait before the first retry, longer before each next (tests). */
  retryMs?: number;
};

/** How many times a broken download is taken up again where it stopped. */
const RETRIES = 5;
/** How many times latest.yml is asked for: just after a release GitHub may not serve it yet. */
const LATEST_TRIES = 3;
const NOT_SAVED =
  "無法存下新版的安裝檔，請確認硬碟還有空間，或防毒軟體沒有擋住它，再試一次";
const INCOMPLETE = "下載的檔案不完整，請再試一次";

/** An error of the file system (a full disk, a file an antivirus holds), not of the network. */
const isFileError = (err: unknown): boolean =>
  typeof (err as NodeJS.ErrnoException | null)?.syscall === "string";

/** What `file` holds so far, hashed, as a broken download resumes after it. */
async function hashedSoFar(
  file: string,
): Promise<{ hash: Hash; received: number }> {
  const hash = createHash("sha512");
  let received = 0;
  try {
    for await (const chunk of createReadStream(file) as AsyncIterable<Buffer>) {
      hash.update(chunk);
      received += chunk.length;
    }
  } catch {
    // Nothing written yet.
    return { hash: createHash("sha512"), received: 0 };
  }
  return { hash, received };
}

const FAILED = "無法連線到 GitHub，請確認網路後再試一次";

/** GitHub answered the download with a status worth asking again for. */
class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** 檢查更新 and 更新, from the student's clicks in 設定. */
export function createUpdater(deps: UpdaterDeps) {
  const get = deps.fetch ?? fetch;
  const retryMs = deps.retryMs ?? 2000;
  const pause = (attempt: number) =>
    new Promise((resolve) => setTimeout(resolve, retryMs * attempt));
  const stallMs = deps.stallMs ?? 30_000;
  let busy = false;

  /** The newest release's latest.yml, asked for again when GitHub has none or the network fails. */
  async function latest(): Promise<Release> {
    let problem = FAILED;
    for (let attempt = 0; attempt < LATEST_TRIES; attempt++) {
      if (attempt > 0) await pause(attempt);
      let res: Response;
      let yml: string;
      try {
        // An answer that never comes would leave 更新 waiting for good.
        res = await get(`${RELEASES}/latest/download/latest.yml`, {
          signal: AbortSignal.timeout(stallMs),
        });
        yml = await res.text();
      } catch {
        problem = FAILED;
        continue;
      }
      if (!res.ok) {
        problem = `GitHub 沒有給新版的資訊（HTTP ${res.status}），請稍後再試`;
        continue;
      }
      const release = parseLatest(yml);
      if (release) return release;
      // A page in its place: a network that wants a sign-in first, such as a school's Wi-Fi.
      problem =
        "收到的不是新版的資訊，網路可能要先登入（例如學校的 Wi-Fi），請確認後再試";
    }
    throw new ActionError(problem);
  }

  /**
   * Downloads the installer to `deps.dir`, checking its size and SHA-512. A school network drops
   * a download of 180 MB now and then, or stalls it: it is taken up again where it stopped. What
   * an earlier 更新 left is kept: a whole installer is used as it is, a part goes on from its end.
   */
  async function download(release: Release): Promise<string> {
    const url = `${RELEASES}/download/v${release.version}/${release.file}`;
    const file = path.join(deps.dir, release.file);
    try {
      await mkdir(deps.dir, { recursive: true });
      // Installers of other versions are of no more use.
      for (const name of await readdir(deps.dir))
        if (name !== release.file)
          await rm(path.join(deps.dir, name), { recursive: true, force: true });
    } catch {
      throw new ActionError(NOT_SAVED);
    }
    let { hash, received } = await hashedSoFar(file);
    let shown = -1;
    if (received >= release.size) {
      if (
        received === release.size &&
        hash.copy().digest("base64") === release.sha512
      ) {
        deps.onProgress({ received, total: release.size });
        return file;
      }
      // Not this installer: it is downloaded again.
      await rm(file, { force: true });
      hash = createHash("sha512");
      received = 0;
    }
    const fail = async (message: string): Promise<never> => {
      await rm(file, { force: true });
      throw new ActionError(message);
    };
    for (let attempt = 0; ; attempt++) {
      if (attempt > 0) {
        await pause(attempt);
        // What reached the file, read again: some of what came may not have been written.
        ({ hash, received } = await hashedSoFar(file));
        // It broke after the last byte: there is nothing left to ask for.
        if (received >= release.size) break;
      }
      const abort = new AbortController();
      let idle: ReturnType<typeof setTimeout> | undefined;
      const awake = () => {
        clearTimeout(idle);
        idle = setTimeout(() => abort.abort(), stallMs);
      };
      // Counted and hashed on the way to the file; more than latest.yml gave stops at once.
      async function* checked(body: AsyncIterable<Uint8Array>) {
        for await (const chunk of body) {
          awake();
          received += chunk.length;
          if (received > release.size)
            throw new Error("larger than latest.yml");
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
        awake();
        const res = await get(url, {
          signal: abort.signal,
          ...(received > 0 && {
            headers: { Range: `bytes=${received}-` },
          }),
        });
        if (!res.ok || !res.body) {
          // GitHub busy for a moment (5xx, 429, 408): asked again like a broken download.
          if (res.status >= 500 || res.status === 429 || res.status === 408)
            throw new HttpError(res.status);
          return await fail(`無法下載新版（HTTP ${res.status}），請稍後再試`);
        }
        // A server that sends the whole file again: it is written from the start.
        if (received > 0 && res.status !== 206) {
          hash = createHash("sha512");
          received = 0;
          shown = -1;
        }
        await pipeline(
          res.body as unknown as AsyncIterable<Uint8Array>,
          checked,
          createWriteStream(file, { flags: received > 0 ? "a" : "w" }),
          // A stall ends the download even where the body does not heed the fetch's signal.
          { signal: abort.signal },
        );
        break;
      } catch (err) {
        if (err instanceof ActionError) throw err;
        if (received > release.size) return await fail(INCOMPLETE);
        if (isFileError(err)) return await fail(NOT_SAVED);
        // What came is kept: the next 更新 goes on from there.
        if (attempt >= RETRIES)
          throw new ActionError(
            err instanceof HttpError
              ? `GitHub 一直沒有給新版的安裝檔（HTTP ${err.status}），請稍後再試`
              : "下載一直中斷，請確認網路穩定後再試一次",
          );
      } finally {
        clearTimeout(idle);
      }
    }
    if (received !== release.size || hash.digest("base64") !== release.sha512)
      await fail(INCOMPLETE);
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
