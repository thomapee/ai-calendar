import { mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Cipher } from "../store";
import { createCredentialStore } from "./credentials";
import { createTronClass } from "./client";
import type { TronClassTransport } from "./electron-session";

const cipher: Cipher = {
  available: () => Promise.resolve(true),
  encrypt: (t) => Promise.resolve(Buffer.from(t, "utf8")),
  decrypt: (b) => Promise.resolve(b.toString("utf8")),
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function setup(routes: Record<string, () => Response>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tc-client-"));
  const credentials = createCredentialStore(
    path.join(dir, "tronclass.json"),
    cipher,
  );
  let loggedIn = false;
  let loginCalls = 0;
  let wrongPassword = false;
  const loginOptions: (boolean | undefined)[] = [];

  const transport: TronClassTransport = {
    fetch: (url) => {
      const u = new URL(url);
      const key = u.pathname + u.search;
      const handler = routes[key] ?? routes[u.pathname];
      if (!loggedIn)
        return Promise.resolve(new Response("login", { status: 401 }));
      if (!handler)
        return Promise.resolve(jsonResponse({ error: "not found" }, 404));
      return Promise.resolve(handler());
    },
    probe: () => Promise.resolve(loggedIn),
    login: async (_creds, options) => {
      loginCalls++;
      loginOptions.push(options?.autoFill);
      if (wrongPassword) {
        // The submitted password is refused and the student closes the window.
        await options?.onAutoFill?.(true);
        throw new Error("已取消登入 TronClass");
      }
      loggedIn = true;
    },
    clearSession: () => {
      loggedIn = false;
      return Promise.resolve();
    },
  };

  const tc = createTronClass({ credentials, transport });
  return {
    dir,
    tc,
    setLoggedIn: (v: boolean) => {
      loggedIn = v;
    },
    getLoginCalls: () => loginCalls,
    loginOptions,
    setWrongPassword: (v: boolean) => {
      wrongPassword = v;
    },
  };
}

test("unconfigured client tells the student to set up TronClass in settings", async () => {
  const { tc } = await setup({});
  expect(await tc.status()).toMatchObject({
    configured: false,
    loggedIn: false,
  });
  await expect(tc.snapshot()).rejects.toThrow("設定 → TronClass");
});

test("saveAccount encrypts credentials, logs in, and auto-relogs when session expires", async () => {
  const { tc, setLoggedIn, getLoginCalls } = await setup({
    "/api/my-courses?page=1&page_size=50": () =>
      jsonResponse({
        courses: [
          {
            id: 101,
            name: "資料結構",
            end_date: "2099-01-31",
            instructors: [{ name: "陳教授" }],
          },
        ],
      }),
  });

  const saved = await tc.saveAccount({
    username: "B11100001",
    password: "pw",
  });
  expect(saved).toMatchObject({
    configured: true,
    username: "B11100001",
    loggedIn: true,
  });
  expect(getLoginCalls()).toBe(1);

  // The session expires before the next 重新整理作業.
  setLoggedIn(false);
  const { courses } = await tc.snapshot();
  expect(getLoginCalls()).toBe(2);
  expect(courses.map((c) => (c.course as { name: string }).name)).toEqual([
    "資料結構",
  ]);
});

test("courseFiles reads every page of a course's homeworks and its activities", async () => {
  const { tc } = await setup({
    "/api/courses/101/activities": () =>
      jsonResponse({
        activities: [
          {
            id: 300,
            type: "material",
            title: "講義一",
            uploads: [{ id: 801, name: "week1.pdf", size: 5120 }],
          },
        ],
      }),
    "/api/courses/101/homework-activities?page=1&page_size=50": () =>
      jsonResponse({
        pages: 2,
        homework_activities: [{ id: 401, title: "作業一" }],
      }),
    "/api/courses/101/homework-activities?page=2&page_size=50": () =>
      jsonResponse({
        pages: 2,
        homework_activities: [{ id: 402, title: "作業二" }],
      }),
  });
  await tc.saveAccount({ username: "u", password: "p" });
  const files = await tc.courseFiles(101);
  expect(files.homeworks).toHaveLength(2);
  expect(files.activities).toMatchObject([{ id: 300 }]);
});

test("downloadFile saves into destination, deduplicates names, and sets read-only for 教材", async () => {
  const { dir, tc } = await setup({
    "/api/uploads/801/blob": () =>
      new Response(Buffer.from("PDF-BYTES"), {
        status: 200,
        headers: { "content-type": "application/pdf" },
      }),
  });
  await tc.saveAccount({
    username: "u",
    password: "p",
  });

  const dest = path.join(dir, "教材");
  const first = await tc.downloadFile({
    uploadId: 801,
    destDir: dest,
    fileName: "講義.pdf",
    readOnly: true,
  });
  expect(first.name).toBe("講義.pdf");
  const saved = path.join(dest, first.name);
  expect(await readFile(saved, "utf8")).toBe("PDF-BYTES");
  // Read-only bit set (no write permission on owner bit).
  expect((await stat(saved)).mode & 0o200).toBe(0);

  const second = await tc.downloadFile({
    uploadId: 801,
    destDir: dest,
    fileName: "講義.pdf",
    readOnly: false,
  });
  expect(second.name).toBe("講義 (2).pdf");
});

test("a newer version replaces a read-only 教材 of the same name", async () => {
  let body = "v1";
  const { dir, tc } = await setup({
    "/api/uploads/801/blob": () =>
      new Response(Buffer.from(body), {
        status: 200,
        headers: { "content-type": "application/pdf" },
      }),
  });
  await tc.saveAccount({ username: "u", password: "p" });
  const dest = path.join(dir, "教材");
  const fileName = "講義.pdf";
  await tc.downloadFile({
    uploadId: 801,
    destDir: dest,
    fileName,
    readOnly: true,
  });
  body = "version 2";
  const got = await tc.downloadFile({
    uploadId: 801,
    destDir: dest,
    fileName,
    readOnly: true,
    replace: true,
  });
  expect(got.name).toBe("講義.pdf");
  expect(await readdir(dest)).toEqual(["講義.pdf"]);
  expect(await readFile(path.join(dest, got.name), "utf8")).toBe("version 2");
  expect((await stat(path.join(dest, got.name))).mode & 0o200).toBe(0);
});

test("a web page in place of the file is never saved as it", async () => {
  const { dir, tc } = await setup({
    "/api/uploads/801/blob": () =>
      new Response("<html>維護中</html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
  });
  await tc.saveAccount({ username: "u", password: "p" });
  await expect(
    tc.downloadFile({ uploadId: 801, destDir: dir, fileName: "講義.pdf" }),
  ).rejects.toThrow("網頁而不是檔案");
  expect((await readdir(dir)).filter((f) => f !== "tronclass.json")).toEqual(
    [],
  );
});

test("a read TronClass refuses with a JSON 403 is told as not open, not as a failed sign-in", async () => {
  const { tc } = await setup({
    "/api/courses/7/activities": () =>
      jsonResponse({ message: "forbidden" }, 403),
  });
  await tc.saveAccount({ username: "u", password: "p" });
  await expect(tc.courseFiles(7)).rejects.toThrow("沒有開放");
});

test("a file TronClass still refuses once signed in is one the teacher has not opened for download", async () => {
  const { dir, tc } = await setup({
    "/api/uploads/801/blob": () => jsonResponse({ message: "forbidden" }, 403),
  });
  await tc.saveAccount({ username: "u", password: "p" });
  await expect(
    tc.downloadFile({ uploadId: 801, destDir: dir, fileName: "講義.pdf" }),
  ).rejects.toThrow("老師沒有開放下載");
});

test("downloadFile follows a blob redirected to a storage host without signing in again", async () => {
  const { dir, tc, getLoginCalls } = await setup({
    "/api/uploads/801/blob": () => {
      const res = new Response(Buffer.from("PDF"), {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });
      Object.defineProperty(res, "url", {
        value: "https://storage.example-cdn.com/obj/Week1.pdf?sig=x",
      });
      return res;
    },
  });
  await tc.saveAccount({
    username: "u",
    password: "p",
  });
  const got = await tc.downloadFile({
    uploadId: 801,
    destDir: dir,
    fileName: "Week1.pdf",
  });
  expect(got.name).toBe("Week1.pdf");
  expect(getLoginCalls()).toBe(1);
});

test("two parallel downloads of the same name both keep their file", async () => {
  // Both bodies end once both are being read, so both downloads reach the naming step at once.
  let reading = 0;
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { dir, tc } = await setup({
    "/api/uploads/801/blob": () => {
      const body = new ReadableStream({
        async pull(c) {
          if (++reading === 2) release();
          await gate;
          c.enqueue(new TextEncoder().encode("A"));
          c.close();
        },
      });
      return new Response(body);
    },
  });
  await tc.saveAccount({
    username: "u",
    password: "p",
  });
  const got = await Promise.all(
    [1, 2].map(() =>
      tc.downloadFile({ uploadId: 801, destDir: dir, fileName: "Week1.pdf" }),
    ),
  );
  expect(got.map((g) => g.name).sort()).toEqual(["Week1 (2).pdf", "Week1.pdf"]);
  expect((await readdir(dir)).filter((n) => n.endsWith(".pdf")).sort()).toEqual(
    ["Week1 (2).pdf", "Week1.pdf"],
  );
});

test("after a refused auto-login the saved password is not sent again until saved anew", async () => {
  const { tc, loginOptions, setWrongPassword } = await setup({});
  const account = {
    username: "u",
    password: "wrong",
  };
  setWrongPassword(true);
  await expect(tc.saveAccount(account)).rejects.toThrow();
  await expect(tc.login()).rejects.toThrow();
  setWrongPassword(false);
  await tc.login();
  await tc.login();
  await tc.saveAccount({ ...account, password: "right" });
  // Auto-fill once; after that only by hand (a hand sign-in proves nothing about the saved
  // password) until the account is saved again.
  expect(loginOptions).toEqual([true, false, false, false, true]);
});

test("a download never replaces a file it reaches through a Windows short name", async () => {
  const { dir, tc } = await setup({
    "/api/uploads/801/blob": () => new Response(Buffer.from("NEW")),
  });
  await writeFile(path.join(dir, "homework answer.pdf"), "OLD");
  await tc.saveAccount({
    username: "u",
    password: "p",
  });
  const got = await tc.downloadFile({
    uploadId: 801,
    destDir: dir,
    fileName: "HOMEWO~1.PDF",
  });
  expect(await readFile(path.join(dir, "homework answer.pdf"), "utf8")).toBe(
    "OLD",
  );
  expect(await readFile(path.join(dir, got.name), "utf8")).toBe("NEW");
});
