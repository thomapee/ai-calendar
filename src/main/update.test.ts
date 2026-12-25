import type { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createUpdater,
  isNewer,
  parseLatest,
  RELEASES,
  startInstaller,
} from "./update";

const installer = Buffer.from("fake installer bytes");
const sha512 = createHash("sha512").update(installer).digest("base64");

const yml = (version: string, hash = sha512, size = installer.length) =>
  `version: ${version}
files:
  - url: ai-calendar-setup-${version}.exe
    sha512: ${hash}
    size: ${size}
path: ai-calendar-setup-${version}.exe
sha512: ${hash}
releaseDate: '2026-12-10T00:00:00.000Z'
`;

/** A GitHub that serves `latest` (latest.yml) and the installer it names. */
function github(latest: string) {
  return vi.fn((u: string) => {
    if (u === `${RELEASES}/latest/download/latest.yml`)
      return Promise.resolve(new Response(latest));
    if (u.startsWith(`${RELEASES}/download/`))
      return Promise.resolve(new Response(installer));
    return Promise.resolve(new Response("", { status: 404 }));
  });
}

async function make(latest: string) {
  const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "upd-")), "dl");
  const install = vi.fn();
  const onProgress = vi.fn();
  const fetch = github(latest);
  const updater = createUpdater({
    version: "0.2.0",
    dir,
    install,
    onProgress,
    fetches: [fetch],
    retryMs: 1,
  });
  return { updater, install, onProgress, fetch, dir };
}

test("reads the version, installer, hash and size from latest.yml", () => {
  expect(parseLatest(yml("0.3.0"))).toEqual({
    version: "0.3.0",
    file: "ai-calendar-setup-0.3.0.exe",
    sha512,
    size: installer.length,
  });
  expect(parseLatest("version: 0.3.0\n")).toBeNull();
  // A path that is not a plain installer name is not taken.
  expect(
    parseLatest(yml("0.3.0").replace(/^path: .*$/m, "path: ..\\x.exe")),
  ).toBeNull();
});

test("compares versions part by part", () => {
  expect(isNewer("0.10.0", "0.9.9")).toBe(true);
  expect(isNewer("1.0.0", "0.99.0")).toBe(true);
  expect(isNewer("0.2.0", "0.2.0")).toBe(false);
  expect(isNewer("0.1.9", "0.2.0")).toBe(false);
});

test("says whether there is a newer version", async () => {
  expect(await (await make(yml("0.3.0"))).updater.check()).toEqual({
    current: "0.2.0",
    latest: "0.3.0",
  });
  expect(await (await make(yml("0.2.0"))).updater.check()).toEqual({
    current: "0.2.0",
    latest: null,
  });
});

test("downloads the newer version's installer, with its progress, and runs it", async () => {
  const { updater, install, onProgress, fetch } = await make(yml("0.3.0"));
  await updater.update();
  expect(fetch).toHaveBeenCalledWith(
    `${RELEASES}/download/v0.3.0/ai-calendar-setup-0.3.0.exe`,
    expect.anything(),
  );
  expect(onProgress).toHaveBeenLastCalledWith({
    received: installer.length,
    total: installer.length,
  });
  expect(install).toHaveBeenCalledTimes(1);
  const file = install.mock.calls[0]![0] as string;
  expect(path.basename(file)).toBe("ai-calendar-setup-0.3.0.exe");
  expect(await readFile(file)).toEqual(installer);
});

test("runs no installer whose hash or size differs, nor one that is not newer", async () => {
  const wrongHash = await make(yml("0.3.0", "AAAA"));
  await expect(wrongHash.updater.update()).rejects.toThrow("下載的檔案不完整");
  expect(wrongHash.install).not.toHaveBeenCalled();

  const wrongSize = await make(yml("0.3.0", sha512, 1));
  await expect(wrongSize.updater.update()).rejects.toThrow("下載的檔案不完整");

  const same = await make(yml("0.2.0"));
  await expect(same.updater.update()).rejects.toThrow("已是最新版");
  expect(same.install).not.toHaveBeenCalled();
});

test("stops a download larger than latest.yml says, and tells progress once a percent", async () => {
  const big = await make(yml("0.3.0", sha512, 4));
  await expect(big.updater.update()).rejects.toThrow("下載的檔案不完整");
  expect(big.install).not.toHaveBeenCalled();

  const many = Buffer.alloc(100_000, 1);
  const hash = createHash("sha512").update(many).digest("base64");
  const onProgress = vi.fn();
  const chunked = createUpdater({
    version: "0.2.0",
    dir: path.join(await mkdtemp(path.join(os.tmpdir(), "upd-")), "dl"),
    install: vi.fn(),
    onProgress,
    fetches: [
      (u) =>
        Promise.resolve(
          u.endsWith("latest.yml")
            ? new Response(yml("0.3.0", hash, many.length))
            : new Response(
                new ReadableStream({
                  start(c) {
                    for (let i = 0; i < many.length; i += 100)
                      c.enqueue(many.subarray(i, i + 100));
                    c.close();
                  },
                }),
              ),
        ),
    ],
  });
  await chunked.update();
  // 1,000 chunks, one event for each percent from 0 to 100.
  expect(onProgress).toHaveBeenCalledTimes(101);
  expect(onProgress).toHaveBeenLastCalledWith({
    received: many.length,
    total: many.length,
  });
});

/** The installer's bytes from `start`, as a server sends them for a Range request or without one. */
function served(init: RequestInit | undefined, body = installer): Response {
  const range = /bytes=(\d+)-/.exec(
    new Headers(init?.headers).get("Range") ?? "",
  );
  return range
    ? new Response(body.subarray(Number(range[1])), { status: 206 })
    : new Response(body);
}

/**
 * A body that sends the installer's first `n` bytes, then breaks or, with `stall`, goes quiet
 * until the fetch is aborted, as net.fetch's body then fails.
 */
function broken(
  n: number,
  stall = false,
  signal?: AbortSignal | null,
): Response {
  let sent = false;
  return new Response(
    new ReadableStream({
      pull(c) {
        if (!sent) {
          sent = true;
          c.enqueue(installer.subarray(0, n));
        } else if (stall)
          return new Promise<void>((resolve) =>
            signal?.addEventListener("abort", () => {
              c.error(new DOMException("aborted", "AbortError"));
              resolve();
            }),
          );
        // Breaking a moment later, as a network does, once the first bytes are written.
        else
          return new Promise<void>((resolve) =>
            setTimeout(() => {
              c.error(new TypeError("net::ERR_CONNECTION_RESET"));
              resolve();
            }, 50),
          );
      },
    }),
  );
}

async function withServer(
  installerFetch: (n: number, init?: RequestInit) => Promise<Response>,
) {
  const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "upd-")), "dl");
  const install = vi.fn<(installer: string) => Promise<void>>(() =>
    Promise.resolve(),
  );
  let n = 0;
  const fetch = vi.fn((u: string, init?: RequestInit) =>
    u.endsWith("latest.yml")
      ? Promise.resolve(new Response(yml("0.3.0")))
      : installerFetch(n++, init),
  );
  const updater = createUpdater({
    version: "0.2.0",
    dir,
    install,
    onProgress: vi.fn(),
    fetches: [fetch],
    // Long enough that a busy computer is not taken for a stalled download.
    stallMs: 1000,
    retryMs: 1,
  });
  return { updater, install, fetch, dir };
}

test("takes a broken download up again where it stopped", async () => {
  const { updater, install, fetch } = await withServer((n, init) =>
    Promise.resolve(n === 0 ? broken(8) : served(init)),
  );
  await updater.update();
  expect(await readFile(install.mock.calls[0]![0])).toEqual(installer);
  const again = fetch.mock.calls.at(-1)![1];
  expect(new Headers(again?.headers).get("Range")).toBe("bytes=8-");
});

test("a download that breaks after its last byte is whole: nothing more is asked for", async () => {
  const { updater, install, fetch } = await withServer((n) =>
    Promise.resolve(
      n === 0 ? broken(installer.length) : new Response("", { status: 416 }),
    ),
  );
  await updater.update();
  expect(await readFile(install.mock.calls[0]![0])).toEqual(installer);
  expect(fetch.mock.calls.filter(([u]) => u.endsWith(".exe"))).toHaveLength(1);
});

test("takes up a download that went quiet, and starts over when the server sends it whole", async () => {
  const { updater, install } = await withServer((n, init) =>
    Promise.resolve(
      n === 0 ? broken(8, true, init?.signal) : new Response(installer),
    ),
  );
  await updater.update();
  expect(await readFile(install.mock.calls[0]![0])).toEqual(installer);
});

test("goes on for as long as each break comes after more of the installer", async () => {
  // One byte at a time, far more breaks than a download that gets no further is allowed.
  const { updater, install } = await withServer((_n, init) => {
    const have = Number(
      /\d+/.exec(new Headers(init?.headers).get("Range") ?? "0")![0],
    );
    return Promise.resolve(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(installer.subarray(have, have + 1));
            setTimeout(() => c.error(new TypeError("reset")), 5);
          },
        }),
        { status: have > 0 ? 206 : 200 },
      ),
    );
  });
  await updater.update();
  expect(await readFile(install.mock.calls[0]![0])).toEqual(installer);
});

test("gives up on a download that gets no further, keeping what came for the next 更新", async () => {
  let well = false;
  const { updater, install, fetch } = await withServer((n, init) =>
    n === 0
      ? Promise.resolve(broken(4))
      : well
        ? Promise.resolve(served(init))
        : Promise.reject(new TypeError("net::ERR_CONNECTION_RESET")),
  );
  await expect(updater.update()).rejects.toThrow("下載一直中斷");
  expect(install).not.toHaveBeenCalled();
  well = true;
  await updater.update();
  expect(await readFile(install.mock.calls[0]![0])).toEqual(installer);
  expect(new Headers(fetch.mock.calls.at(-1)![1]?.headers).get("Range")).toBe(
    "bytes=4-",
  );
});

test("a download that ends early, or gets a page in its place, goes on from what came", async () => {
  const { updater, install, fetch } = await withServer((n, init) =>
    Promise.resolve(
      n === 0
        ? new Response(installer.subarray(0, 6))
        : n === 1
          ? new Response("<html>請先登入</html>", {
              headers: { "Content-Length": "25" },
            })
          : served(init),
    ),
  );
  await updater.update();
  expect(await readFile(install.mock.calls[0]![0])).toEqual(installer);
  expect(new Headers(fetch.mock.calls.at(-1)![1]?.headers).get("Range")).toBe(
    "bytes=6-",
  );
});

test("reaches GitHub by the other way when the first does not work", async () => {
  const { dir } = await make(yml("0.3.0"));
  const install = vi.fn<(installer: string) => Promise<void>>(() =>
    Promise.resolve(),
  );
  const updater = createUpdater({
    version: "0.2.0",
    dir,
    install,
    onProgress: vi.fn(),
    fetches: [
      () => Promise.reject(new TypeError("net::ERR_PROXY_CONNECTION_FAILED")),
      github(yml("0.3.0")),
    ],
    retryMs: 1,
  });
  expect((await updater.check()).latest).toBe("0.3.0");
  await updater.update();
  expect(await readFile(install.mock.calls[0]![0])).toEqual(installer);
});

test("does not wait for a slow answer when another way answers", async () => {
  const updater = createUpdater({
    version: "0.2.0",
    dir: os.tmpdir(),
    install: vi.fn(),
    onProgress: vi.fn(),
    fetches: [() => new Promise(() => undefined), github(yml("0.3.0"))],
    hedgeMs: 5,
  });
  expect((await updater.check()).latest).toBe("0.3.0");
});

test("更新 goes on with the version 檢查更新 found when latest.yml cannot be read again", async () => {
  const { dir } = await make(yml("0.3.0"));
  const install = vi.fn(() => Promise.resolve());
  const serve = github(yml("0.3.0"));
  let checked = false;
  const updater = createUpdater({
    version: "0.2.0",
    dir,
    install,
    onProgress: vi.fn(),
    fetches: [
      (u) =>
        checked && u.endsWith("latest.yml")
          ? Promise.reject(new TypeError("fetch failed"))
          : serve(u),
    ],
    retryMs: 1,
  });
  await updater.check();
  checked = true;
  await updater.update();
  expect(install).toHaveBeenCalledOnce();
});

test("says how much space an update needs before downloading it", async () => {
  const { dir } = await make(yml("0.3.0"));
  const fetch = github(yml("0.3.0", sha512, 180_000_000));
  const updater = createUpdater({
    version: "0.2.0",
    dir,
    install: vi.fn(),
    onProgress: vi.fn(),
    fetches: [fetch],
    freeSpace: () => Promise.resolve(1e9),
  });
  await expect(updater.update()).rejects.toThrow("更新需要約 1.6 GB");
  expect(fetch.mock.calls.filter(([u]) => u.endsWith(".exe"))).toEqual([]);
});

/** A `spawn` whose child then emits `events`. */
function spawning(...events: [string, unknown][]) {
  return vi.fn(() => {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    setTimeout(() => {
      for (const [name, value] of events) child.emit(name, value);
    });
    return child;
  }) as unknown as typeof spawn;
}

test("the app closes only for an installer that keeps running", async () => {
  await startInstaller("C:\\t\\x.exe", spawning(["spawn", null]), 20);
  await expect(
    startInstaller("x.exe", spawning(["error", new Error("EACCES")]), 20),
  ).rejects.toThrow("EACCES");
  await expect(
    startInstaller("x.exe", spawning(["spawn", null], ["exit", 1]), 20),
  ).rejects.toThrow("the installer ended (1)");
});

test("asks again when GitHub is busy for a moment, and says so when it stays busy", async () => {
  const busy = () => new Response("", { status: 503 });
  const once = await withServer((n, init) =>
    Promise.resolve(n === 0 ? busy() : served(init)),
  );
  await once.updater.update();
  expect(await readFile(once.install.mock.calls[0]![0])).toEqual(installer);

  const always = await withServer(() => Promise.resolve(busy()));
  await expect(always.updater.update()).rejects.toThrow(
    "GitHub 一直沒有給新版的安裝檔（HTTP 503）",
  );
});

test("uses an installer an earlier 更新 downloaded whole, and removes those of other versions", async () => {
  const { updater, install, fetch, dir } = await make(yml("0.3.0"));
  install.mockRejectedValue(new Error("spawn EACCES"));
  await expect(updater.update()).rejects.toThrow("無法執行新版安裝檔");
  // Held for a moment by an antivirus: tried again.
  install.mockReset().mockRejectedValueOnce(new Error("spawn EBUSY"));
  await writeFile(path.join(dir, "ai-calendar-setup-0.2.5.exe"), "old");
  await updater.update();
  const downloads = fetch.mock.calls.filter(([u]) => u.endsWith(".exe"));
  expect(downloads).toHaveLength(1);
  expect(await readdir(dir)).toEqual(["ai-calendar-setup-0.3.0.exe"]);
  expect(install).toHaveBeenCalledTimes(2);
});

test("downloads again an installer left whole but not the one latest.yml names", async () => {
  const { updater, install, dir } = await make(yml("0.3.0"));
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, "ai-calendar-setup-0.3.0.exe"),
    Buffer.alloc(installer.length, 7),
  );
  await updater.update();
  expect(await readFile(install.mock.calls[0]![0] as string)).toEqual(
    installer,
  );
});

test("asks GitHub again when it has no latest.yml yet, and says why when it never does", async () => {
  let calls = 0;
  const late = createUpdater({
    version: "0.2.0",
    dir: os.tmpdir(),
    install: vi.fn(),
    onProgress: vi.fn(),
    retryMs: 1,
    fetches: [
      () =>
        Promise.resolve(
          ++calls === 1
            ? new Response("", { status: 404 })
            : new Response(yml("0.3.0")),
        ),
    ],
  });
  expect((await late.check()).latest).toBe("0.3.0");

  const missing = createUpdater({
    version: "0.2.0",
    dir: os.tmpdir(),
    install: vi.fn(),
    onProgress: vi.fn(),
    retryMs: 1,
    fetches: [() => Promise.resolve(new Response("", { status: 404 }))],
  });
  await expect(missing.check()).rejects.toThrow("HTTP 404");

  const wifi = createUpdater({
    version: "0.2.0",
    dir: os.tmpdir(),
    install: vi.fn(),
    onProgress: vi.fn(),
    retryMs: 1,
    fetches: [
      () => Promise.resolve(new Response("<html>請先登入校園網路</html>")),
    ],
  });
  await expect(wifi.check()).rejects.toThrow("網路可能要先登入");
});

test("says the installer could not be saved when its folder cannot be made", async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), "upd-"));
  await writeFile(path.join(base, "file"), "");
  const updater = createUpdater({
    version: "0.2.0",
    dir: path.join(base, "file", "dl"),
    install: vi.fn(),
    onProgress: vi.fn(),
    fetches: [github(yml("0.3.0"))],
    retryMs: 1,
  });
  await expect(updater.update()).rejects.toThrow("無法存下新版的安裝檔");
});

test("says so when the installer cannot be started", async () => {
  const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "upd-")), "dl");
  const updater = createUpdater({
    version: "0.2.0",
    dir,
    install: () => Promise.reject(new Error("spawn EACCES")),
    onProgress: vi.fn(),
    fetches: [github(yml("0.3.0"))],
    retryMs: 1,
  });
  await expect(updater.update()).rejects.toThrow("無法執行新版安裝檔");
});

test("says when GitHub cannot be reached or has no latest.yml", async () => {
  const offline = createUpdater({
    version: "0.2.0",
    dir: os.tmpdir(),
    install: vi.fn(),
    onProgress: vi.fn(),
    fetches: [() => Promise.reject(new TypeError("fetch failed"))],
    retryMs: 1,
  });
  await expect(offline.check()).rejects.toThrow("無法連線到 GitHub");
  // The connection drops after the headers, while latest.yml is being read.
  const dropped = createUpdater({
    version: "0.2.0",
    dir: os.tmpdir(),
    install: vi.fn(),
    onProgress: vi.fn(),
    fetches: [
      () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              pull: (c) => c.error(new TypeError("terminated")),
            }),
          ),
        ),
    ],
    retryMs: 1,
  });
  await expect(dropped.check()).rejects.toThrow("無法連線到 GitHub");
  await expect((await make("not yaml")).updater.check()).rejects.toThrow(
    "收到的不是新版的資訊",
  );
});

test("does not wait for good for an answer that never comes", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "update-"));
  const updater = createUpdater({
    version: "0.2.0",
    dir,
    install: vi.fn(),
    onProgress: vi.fn(),
    fetches: [
      (_url, init) =>
        new Promise((_, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          ),
        ),
    ],
    stallMs: 20,
    retryMs: 1,
  });
  await expect(updater.check()).rejects.toThrow("無法連線到 GitHub");
});
