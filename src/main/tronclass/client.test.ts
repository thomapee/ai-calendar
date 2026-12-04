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
  await expect(tc.overview("courses")).rejects.toThrow("設定 → TronClass");
});

test("saveAccount encrypts credentials, logs in, and auto-relogs when session expires", async () => {
  const { tc, setLoggedIn, getLoginCalls } = await setup({
    "/api/my-courses?page=1&page_size=50": () =>
      jsonResponse({
        courses: [
          {
            id: 101,
            name: "資料結構",
            is_closed: false,
            instructors: [{ name: "陳教授" }],
          },
        ],
      }),
    "/api/todos": () =>
      jsonResponse({
        todo_list: [
          {
            id: 501,
            course_id: 101,
            course_name: "資料結構",
            title: "Lab 1",
            type: "homework",
            end_time: "2026-12-02T15:59:00Z",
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

  // Simulate session expiring before the AI queries TronClass.
  setLoggedIn(false);
  const courses = await tc.overview("courses");
  expect(getLoginCalls()).toBe(2);
  expect(courses).toContain("資料結構");
  expect(courses).toContain('"id":101');

  const todos = await tc.overview("todos");
  expect(todos).toContain("Lab 1");
  expect(todos).toContain("2026-12-02 23:59");
});

test("course sections fetch homeworks (paginated), materials, bulletins, exams, scores, and activity detail", async () => {
  const { tc } = await setup({
    "/api/courses/101": () =>
      jsonResponse({
        id: 101,
        name: "微積分",
        course_outline: "<p>極限與微分</p>",
      }),
    "/api/courses/101/modules": () =>
      jsonResponse({ modules: [{ id: 1, name: "第一週" }] }),
    "/api/courses/101/activities": () =>
      jsonResponse({
        activities: [
          {
            id: 300,
            module_id: 1,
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
    "/api/courses/101/bulletins?page=1&page_size=50": () =>
      jsonResponse({
        bulletins: [{ title: "期中考通知", content: "<p>下週三考試</p>" }],
      }),
    "/api/courses/101/exams?page=1&page_size=50": () =>
      jsonResponse({ exams: [{ id: 601, title: "第一次小考", score: 95 }] }),
    "/api/courses/101/my-score": () =>
      jsonResponse({
        final_score: 92,
        homework_scores: [{ title: "作業一", score: 90 }],
      }),
    "/api/activities/401": () =>
      jsonResponse({
        id: 401,
        type: "homework",
        title: "作業一",
        data: { description: "<p>完成習題 1-5</p>" },
        uploads: [{ id: 901, name: "hw1.pdf", size: 4096 }],
      }),
  });

  await tc.saveAccount({
    username: "u",
    password: "p",
  });

  expect(await tc.course(101, "summary")).toContain("極限與微分");
  const hws = await tc.course(101, "homeworks");
  expect(hws).toContain("作業一");
  expect(hws).toContain("作業二");
  expect(await tc.course(101, "materials")).toContain('"id":801');
  expect(await tc.course(101, "bulletins")).toContain("期中考通知");
  expect(await tc.course(101, "exams")).toContain("第一次小考");
  expect(await tc.course(101, "scores")).toContain("92");
  const detail = await tc.course(101, "activity", { activityId: 401 });
  expect(detail).toContain("完成習題 1-5");
  expect(detail).toContain('"id":901');
});

test("downloadFile saves into destination, deduplicates names, and sets read-only for 教材", async () => {
  const { dir, tc } = await setup({
    "/api/uploads/801/blob": () =>
      new Response(Buffer.from("PDF-BYTES"), {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-disposition":
            "attachment; filename*=UTF-8''%E8%AC%9B%E7%BE%A9.pdf",
        },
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
    readOnly: true,
  });
  expect(first.name).toBe("講義.pdf");
  expect(await readFile(first.path, "utf8")).toBe("PDF-BYTES");
  // Read-only bit set (no write permission on owner bit).
  expect((await stat(first.path)).mode & 0o200).toBe(0);

  const second = await tc.downloadFile({
    uploadId: 801,
    destDir: dest,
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
  expect(await readFile(got.path, "utf8")).toBe("version 2");
  expect((await stat(got.path)).mode & 0o200).toBe(0);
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
    "/api/courses/7/bulletins": () =>
      jsonResponse({ message: "forbidden" }, 403),
  });
  await tc.saveAccount({ username: "u", password: "p" });
  await expect(tc.course(7, "bulletins")).rejects.toThrow("沒有開放");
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
  const got = await tc.downloadFile({ uploadId: 801, destDir: dir });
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
      return new Response(body, {
        headers: { "content-disposition": 'attachment; filename="Week1.pdf"' },
      });
    },
  });
  await tc.saveAccount({
    username: "u",
    password: "p",
  });
  const got = await Promise.all(
    [1, 2].map(() => tc.downloadFile({ uploadId: 801, destDir: dir })),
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
  expect(await readFile(got.path, "utf8")).toBe("NEW");
});
