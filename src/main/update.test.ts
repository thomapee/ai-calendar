import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createUpdater, isNewer, parseLatest, RELEASES } from "./update";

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
    fetch,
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
    fetch: (u) =>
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
    fetch,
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

test("gives up on a download that keeps breaking, keeping what came for the next 更新", async () => {
  const { updater, install, fetch } = await withServer((n, init) =>
    // Six tries break after 4 bytes; the next 更新 finds GitHub well again.
    Promise.resolve(n < 6 ? broken(4) : served(init)),
  );
  await expect(updater.update()).rejects.toThrow("下載一直中斷");
  expect(install).not.toHaveBeenCalled();
  await updater.update();
  expect(await readFile(install.mock.calls[0]![0])).toEqual(installer);
  expect(new Headers(fetch.mock.calls.at(-1)![1]?.headers).get("Range")).toBe(
    "bytes=4-",
  );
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
  const gone = await withServer(() =>
    Promise.resolve(new Response("", { status: 404 })),
  );
  await expect(gone.updater.update()).rejects.toThrow(
    "無法下載新版（HTTP 404）",
  );
  // Not asked again: the release is not there.
  expect(
    gone.fetch.mock.calls.filter(([u]) => u.endsWith(".exe")),
  ).toHaveLength(1);
});

test("uses an installer an earlier 更新 downloaded whole, and removes those of other versions", async () => {
  const { updater, install, fetch, dir } = await make(yml("0.3.0"));
  install.mockRejectedValueOnce(new Error("spawn EACCES"));
  await expect(updater.update()).rejects.toThrow("無法執行新版安裝檔");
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
    fetch: () =>
      Promise.resolve(
        ++calls === 1
          ? new Response("", { status: 404 })
          : new Response(yml("0.3.0")),
      ),
  });
  expect((await late.check()).latest).toBe("0.3.0");

  const missing = createUpdater({
    version: "0.2.0",
    dir: os.tmpdir(),
    install: vi.fn(),
    onProgress: vi.fn(),
    retryMs: 1,
    fetch: () => Promise.resolve(new Response("", { status: 404 })),
  });
  await expect(missing.check()).rejects.toThrow("HTTP 404");

  const wifi = createUpdater({
    version: "0.2.0",
    dir: os.tmpdir(),
    install: vi.fn(),
    onProgress: vi.fn(),
    retryMs: 1,
    fetch: () => Promise.resolve(new Response("<html>請先登入校園網路</html>")),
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
    fetch: github(yml("0.3.0")),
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
    fetch: github(yml("0.3.0")),
  });
  await expect(updater.update()).rejects.toThrow("無法執行新版安裝檔");
});

test("says when GitHub cannot be reached or has no latest.yml", async () => {
  const offline = createUpdater({
    version: "0.2.0",
    dir: os.tmpdir(),
    install: vi.fn(),
    onProgress: vi.fn(),
    fetch: () => Promise.reject(new TypeError("fetch failed")),
    retryMs: 1,
  });
  await expect(offline.check()).rejects.toThrow("無法連線到 GitHub");
  // The connection drops after the headers, while latest.yml is being read.
  const dropped = createUpdater({
    version: "0.2.0",
    dir: os.tmpdir(),
    install: vi.fn(),
    onProgress: vi.fn(),
    fetch: () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            pull: (c) => c.error(new TypeError("terminated")),
          }),
        ),
      ),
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
    fetch: (_url, init) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        ),
      ),
    stallMs: 20,
    retryMs: 1,
  });
  await expect(updater.check()).rejects.toThrow("無法連線到 GitHub");
});
