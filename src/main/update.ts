import type { ChildProcess, spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rm, stat, statfs } from "node:fs/promises";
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

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type UpdaterDeps = {
  /** The app's version. */
  version: string;
  /** Where the installer is downloaded to. */
  dir: string;
  /**
   * Runs the downloaded installer, which updates and reopens the app, and quits this one; rejects
   * when the installer cannot be started.
   */
  install: (installer: string) => Promise<void>;
  onProgress: (progress: UpdateProgress) => void;
  /**
   * The ways to reach GitHub, taken in turn when one fails. In the app: Electron's net.fetch,
   * which goes through the system's proxy, then Node's own, which goes straight to GitHub.
   */
  fetches?: Fetch[];
  /** The bytes free on the drive of `dir`. */
  freeSpace?: (dir: string) => Promise<number>;
  /** How long a request may go without data before it is given up and asked again (tests). */
  stallMs?: number;
  /** How long latest.yml may take before the next way is tried alongside (tests). */
  hedgeMs?: number;
  /** The wait before the first retry, longer before each next (tests). */
  retryMs?: number;
};

/**
 * How many times in a row a download may break without getting further before 更新 gives up. A
 * break after more has come does not count: a poor network gets there in the end.
 */
const MISSES = 8;
/** How many times latest.yml is asked for: just after a release GitHub may not serve it yet. */
const LATEST_TRIES = 6;
const INSTALL_TRIES = 4;
/** How many whole installers with a wrong SHA-512 are thrown away and downloaded again. */
const SPOILED = 2;
/**
 * The free space an update needs, in sizes of the installer: Windows holds the installer's
 * package, its unpacked files and the app being installed at once. Without it the installer would
 * stop after removing the old version.
 */
const SPACE = 9;

const FAILED = "無法連線到 GitHub，請確認網路後再試一次";
const NOT_SAVED =
  "無法存下新版的安裝檔，請確認硬碟還有空間，或防毒軟體沒有擋住它，再試一次";
const INCOMPLETE = "下載的檔案不完整，請再試一次";
const SIGN_IN =
  "收到的不是新版的資訊，網路可能要先登入（例如學校的 Wi-Fi），請確認後再試";

/** An error of the file system (a full disk, a file an antivirus holds), not of the network. */
const isFileError = (err: unknown): boolean =>
  typeof (err as NodeJS.ErrnoException | null)?.syscall === "string" &&
  typeof (err as NodeJS.ErrnoException).path === "string";

/** The size of `file`, 0 when there is none. */
const sizeOf = (file: string): Promise<number> =>
  stat(file).then(
    (s) => s.size,
    () => 0,
  );

async function sha512Of(file: string): Promise<string> {
  const hash = createHash("sha512");
  await pipeline(createReadStream(file), hash);
  return hash.digest("base64");
}

/** Never from a cache: it could hold an old release. */
const FRESH: RequestInit = { cache: "no-store", credentials: "omit" };

/** An answer from GitHub, or from something in its place, that is not what was asked for. */
class BadAnswer extends Error {}

/** 檢查更新 and 更新, from the student's clicks in 設定. */
export function createUpdater(deps: UpdaterDeps) {
  const fetches = deps.fetches ?? [fetch];
  const retryMs = deps.retryMs ?? 2000;
  const stallMs = deps.stallMs ?? 30_000;
  const hedgeMs = deps.hedgeMs ?? 5000;
  const freeSpace =
    deps.freeSpace ??
    (async (dir) => {
      const s = await statfs(dir);
      return s.bavail * s.bsize;
    });
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  /** Longer each time, up to five times the first. */
  const pause = (attempt: number) => sleep(retryMs * Math.min(attempt, 5));
  let busy = false;
  /** The newest release found so far, for when GitHub cannot be asked again at 更新. */
  let known: Release | null = null;

  async function askLatest(get: Fetch): Promise<Release> {
    const res = await get(`${RELEASES}/latest/download/latest.yml`, {
      ...FRESH,
      // An answer that never comes would leave 更新 waiting for good.
      signal: AbortSignal.timeout(stallMs),
    });
    const yml = await res.text();
    if (!res.ok)
      throw new BadAnswer(
        `GitHub 沒有給新版的資訊（HTTP ${res.status}），請稍後再試`,
      );
    const release = parseLatest(yml);
    // A page in its place: a network that wants a sign-in first, such as a school's Wi-Fi.
    if (!release) throw new BadAnswer(SIGN_IN);
    return release;
  }

  /**
   * The newest release. The next try starts when the one before fails or is slow to answer, by
   * the next way to GitHub; the first answer counts.
   */
  async function latest(): Promise<Release> {
    let problem = FAILED;
    let found = false;
    const tries: Promise<Release>[] = [];
    for (let i = 0; i < LATEST_TRIES; i++) {
      const before = tries[i - 1];
      const turn = before
        ? Promise.race([
            new Promise<void>((resolve) => {
              before.catch(() => void pause(1).then(resolve));
            }),
            sleep(hedgeMs * i),
          ])
        : Promise.resolve();
      tries.push(
        turn.then(async () => {
          if (found) throw new Error("already found");
          try {
            return await askLatest(fetches[i % fetches.length]!);
          } catch (err) {
            if (err instanceof BadAnswer) problem = err.message;
            throw err;
          }
        }),
      );
    }
    try {
      known = await Promise.any(tries);
      return known;
    } catch {
      throw new ActionError(problem);
    } finally {
      found = true;
    }
  }

  /** Downloads what `file` lacks of the installer after its first `have` bytes. */
  async function fetchRest(
    get: Fetch,
    release: Release,
    file: string,
    have: number,
    onReceived: (received: number) => void,
  ): Promise<void> {
    const abort = new AbortController();
    let idle: ReturnType<typeof setTimeout> | undefined;
    const awake = () => {
      clearTimeout(idle);
      idle = setTimeout(() => abort.abort(), stallMs);
    };
    try {
      awake();
      const res = await get(
        `${RELEASES}/download/v${release.version}/${release.file}`,
        {
          ...FRESH,
          signal: abort.signal,
          ...(have > 0 && { headers: { Range: `bytes=${have}-` } }),
        },
      );
      const refuse = (message: string): never => {
        // Its body is not wanted.
        abort.abort();
        throw new BadAnswer(message);
      };
      if (!res.ok || !res.body)
        return refuse(
          `GitHub 一直沒有給新版的安裝檔（HTTP ${res.status}），請稍後再試`,
        );
      // A server that sends the whole file again: it is written from the start.
      let received = res.status === 206 ? have : 0;
      const start = /^bytes (\d+)-/.exec(
        res.headers.get("Content-Range") ?? "",
      );
      const length = res.headers.get("Content-Length");
      // Anything else must not be written over what came before, such as a Wi-Fi's sign-in page.
      if (
        (start && Number(start[1]) !== received) ||
        (length !== null && Number(length) !== release.size - received)
      )
        return refuse(SIGN_IN);
      const counted = async function* (body: AsyncIterable<Uint8Array>) {
        for await (const chunk of body) {
          awake();
          received += chunk.length;
          if (received > release.size) return refuse(INCOMPLETE);
          onReceived(received);
          yield chunk;
        }
      };
      await pipeline(
        res.body as unknown as AsyncIterable<Uint8Array>,
        counted,
        createWriteStream(file, { flags: received > 0 ? "a" : "w" }),
        // A stall ends the download even where the body does not heed the fetch's signal.
        { signal: abort.signal },
      );
    } finally {
      clearTimeout(idle);
    }
  }

  /**
   * Downloads the installer to `deps.dir`, checking its size and SHA-512 on the disk. A school
   * network drops a download of 180 MB now and then, or stalls it: it is taken up again where it
   * stopped, for as long as it gets further. What an earlier 更新 left is kept: a whole installer
   * is used as it is, a part goes on from its end.
   */
  async function download(release: Release): Promise<string> {
    const file = path.join(deps.dir, release.file);
    let names: string[];
    try {
      await mkdir(deps.dir, { recursive: true });
      names = await readdir(deps.dir);
    } catch {
      throw new ActionError(NOT_SAVED);
    }
    // Installers of other versions are of no more use; one still held by Windows can stay.
    for (const name of names)
      if (name !== release.file)
        await rm(path.join(deps.dir, name), {
          recursive: true,
          force: true,
        }).catch(() => undefined);
    const free = await freeSpace(deps.dir).catch(() => Infinity);
    const needed = release.size * SPACE - (await sizeOf(file));
    if (free < needed)
      throw new ActionError(
        `硬碟空間不足：更新需要約 ${(needed / 1e9).toFixed(1)} GB，請清出空間後再試一次`,
      );

    // One event a percent, not one a chunk: an installer of 180 MB comes in thousands.
    let shown = -1;
    const show = (received: number) => {
      const percent = Math.floor((received / release.size) * 100);
      if (percent === shown) return;
      shown = percent;
      deps.onProgress({ received, total: release.size });
    };
    /** The furthest the download got; a break counts as a miss unless it got well past it. */
    let furthest = await sizeOf(file);
    let misses = 0;
    let spoiled = 0;
    let way = 0;
    for (;;) {
      try {
        let have = await sizeOf(file);
        if (have < release.size) {
          await fetchRest(
            fetches[way % fetches.length]!,
            release,
            file,
            have,
            show,
          );
          have = await sizeOf(file);
          // The body ended early, as if it were whole.
          if (have < release.size) throw new Error("ended early");
        }
        if (
          have === release.size &&
          (await sha512Of(file)) === release.sha512
        ) {
          show(have);
          return file;
        }
        // Not this installer: it is downloaded again from the start.
        await rm(file, { force: true, maxRetries: 5 });
        if (spoiled++ >= SPOILED) throw new ActionError(INCOMPLETE);
        furthest = 0;
      } catch (err) {
        if (err instanceof ActionError) throw err;
        if ((err as NodeJS.ErrnoException).code === "ENOSPC")
          throw new ActionError(NOT_SAVED);
        const have = await sizeOf(file);
        const further = have - furthest > release.size / 1000;
        furthest = Math.max(furthest, have);
        misses = further ? 0 : misses + 1;
        // What came is kept: the next 更新 goes on from there.
        if (misses > MISSES)
          throw new ActionError(
            err instanceof BadAnswer
              ? err.message
              : isFileError(err)
                ? NOT_SAVED
                : "下載一直中斷，請確認網路穩定後再試一次",
          );
        // The way that works is kept; one that does not makes room for the next.
        if (!further) way++;
        await pause(misses + 1);
      }
    }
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
        const release = await latest().catch((err: unknown) => {
          if (known) return known;
          throw err;
        });
        if (!isNewer(release.version, deps.version))
          throw new ActionError("已是最新版");
        const installer = await download(release);
        for (let attempt = 1; ; attempt++) {
          try {
            await deps.install(installer);
            return;
          } catch {
            // An antivirus holds a new .exe for a moment while it looks at it.
            if (attempt >= INSTALL_TRIES)
              throw new ActionError(
                "無法執行新版安裝檔，可能被防毒軟體擋住了，請再試一次",
              );
            await pause(attempt);
          }
        }
      } finally {
        busy = false;
      }
    },
  };
}

export type Updater = ReturnType<typeof createUpdater>;

/**
 * Starts the installer as electron-updater does: silent, as an update (the student's data stays),
 * and reopening the app when done. It waits for this app to close, so one that ends within
 * `settleMs` did not work (an antivirus ended it, another installer is running), and the app must
 * stay open.
 */
export function startInstaller(
  installer: string,
  spawn: typeof nodeSpawn,
  settleMs = 1500,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(
      installer,
      ["--updated", "/S", "--force-run"],
      // Not the app's own folder, which the installer replaces.
      { detached: true, stdio: "ignore", cwd: path.dirname(installer) },
    );
    child.once("error", reject);
    child.once("exit", (code) =>
      reject(new Error(`the installer ended (${code})`)),
    );
    child.once("spawn", () => {
      child.unref();
      setTimeout(resolve, settleMs);
    });
  });
}
