import { createHash } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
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
  });
  return { updater, install, onProgress, fetch };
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
  });
  await expect(offline.check()).rejects.toThrow("無法連線到 GitHub");
  await expect((await make("not yaml")).updater.check()).rejects.toThrow(
    "找不到最新版的資訊",
  );
});
