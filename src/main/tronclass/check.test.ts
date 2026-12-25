import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { deleteCourses } from "../actions";
import { openTempStore } from "../actions/test-helpers";
import { realDisk } from "../courses";
import { createTronClassCheck } from "./check";
import { createTronClass } from "./client";
import { createTronClassDownload } from "./download";
import { createCredentialStore } from "./credentials";
import type { TronClassDownloadProgress } from "../../shared/tronclass";
import type { TronClassTransport } from "./electron-session";
import type { Fetch } from "./ncue";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

type Routes = Record<string, () => Response | Promise<Response>>;

const ROUTES: Routes = {
  "/api/my-courses": () =>
    json({
      courses: [
        { id: 101, name: "資料結構", end_date: "2099-01-31" },
        { id: 102, name: "線性代數", end_date: "2099-01-31" },
        { id: 99, name: "去年的課", end_date: "2020-07-31" },
      ],
    }),
  "/api/courses/101/homework-activities": () =>
    json({
      homework_activities: [
        {
          id: 401,
          title: "Lab 1",
          end_time: "2026-12-02T15:59:00Z",
          data: { description: "<p>完成 1-5 題</p>" },
          uploads: [{ id: 901, name: "lab1.pdf", size: 3 }],
        },
      ],
    }),
  "/api/courses/101/activities": () =>
    json({
      activities: [
        {
          type: "material",
          uploads: [
            { id: 801, name: "ch1.pdf", size: 3 },
            { id: 802, name: "lecture.mp4", size: 3 },
          ],
        },
      ],
    }),
  "/api/courses/102/homework-activities": () => json({}, 500),
  "/api/uploads/801/blob": () => new Response("PDF"),
  "/api/uploads/901/blob": () => new Response("LAB"),
};

async function setup(
  extra: () => Routes = () => ({}),
  {
    publicFetch,
    today,
  }: {
    publicFetch?: Fetch;
    today?: () => string;
  } = {},
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tc-check-"));
  const routes = { ...ROUTES, ...extra() };
  const requests: string[] = [];
  const transport: TronClassTransport = {
    fetch: (url) => {
      const { pathname } = new URL(url);
      requests.push(pathname);
      const route = routes[pathname];
      return Promise.resolve(route ? route() : json({}, 404));
    },
    probe: () => Promise.resolve(true),
    login: () => Promise.resolve(),
    clearSession: () => Promise.resolve(),
  };
  const credentials = createCredentialStore(path.join(dir, "tc.json"), {
    available: () => Promise.resolve(true),
    encrypt: (t) => Promise.resolve(Buffer.from(t)),
    decrypt: (b) => Promise.resolve(b.toString()),
  });
  await credentials.set({
    username: "u",
    password: "p",
  });
  const store = await openTempStore();
  const disk = realDisk(path.join(dir, "AI日曆"));
  const tronclass = createTronClass({ credentials, transport });
  const downloadProgress: TronClassDownloadProgress[] = [];
  const download = createTronClassDownload({
    tronclass,
    store,
    disk,
    onProgress: (p) => downloadProgress.push(p),
  });
  const check = createTronClassCheck({
    tronclass,
    store,
    disk,
    publicFetch,
    today,
  });
  return { dir, store, check, download, downloadProgress, requests };
}

test("a check brings in courses and 作業 as one undo entry, no files or notices, and a second check repeats nothing", async () => {
  const { store, check, requests } = await setup();

  const first = await check();
  expect(first).toMatchObject({
    newCourses: ["資料結構", "線性代數"],
    newAssignments: [{ course: "資料結構", title: "Lab 1" }],
    errors: [{ course: "線性代數", message: "TronClass 請求失敗（HTTP 500）" }],
  });
  const [course] = store.data.courses;
  expect(course).toMatchObject({ name: "資料結構", tronclassId: 101 });
  expect(store.data.assignments[0]).toMatchObject({
    title: "Lab 1",
    due: "2026-12-02T23:59",
    description: "完成 1-5 題",
    tronclassId: 401,
  });
  expect(requests).not.toContain("/api/courses/99/homework-activities");
  // Per course: homeworks, nothing else; no school messages.
  expect(requests.filter((r) => r.startsWith("/api/courses/101/"))).toEqual([
    "/api/courses/101/homework-activities",
  ]);
  expect(requests).not.toContain("/api/alert/messages");
  expect(requests.filter((r) => r.endsWith("/blob"))).toEqual([]);

  const second = await check();
  expect(second).toMatchObject({
    newCourses: [],
    newAssignments: [],
  });
  expect(await store.undo()).toBe("TronClass 同步");
  expect(store.canUndo()).toBe(false);
});

test("at NCUE new courses get their looked-up class times as an undo entry of their own; a failed lookup is retried silently until two weeks into the semester, then reported once", async () => {
  const queried: string[] = [];
  const publicFetch: Fetch = (_url, init) => {
    if (!init?.method)
      return Promise.resolve(
        new Response('<input name="__RequestVerificationToken" value="t">'),
      );
    const code = new URLSearchParams(init.body as string).get("scr_selcode");
    queried.push(code ?? "");
    return Promise.resolve(
      code === "41005"
        ? new Response(
            '<tr><td data-th="課程代碼">41005</td><td data-th="時間地點">(一) 05-06 13102</td></tr>',
          )
        : new Response("", { status: 500 }),
    );
  };
  let today = "2026-09-01";
  const { store, check } = await setup(
    () => ({
      "/api/my-courses": () =>
        json({
          courses: [
            { id: 101, name: "資料結構", course_code: "115_1_41005" },
            { id: 102, name: "線性代數", course_code: "115_1_00309" },
          ],
        }),
    }),
    { publicFetch, today: () => today },
  );

  const first = await check();
  expect(first.scheduledCourses).toEqual(["資料結構"]);
  const lookupNotes = (r: { errors: { message: string }[] }) =>
    r.errors.filter((e) => e.message.includes("上課時間"));
  expect(lookupNotes(first)).toEqual([]);
  expect(store.data.events).toMatchObject([
    {
      title: "資料結構",
      date: "2026-09-14",
      start: "13:10",
      end: "14:55",
      notes: "教室：13102",
      repeat: { until: "2027-01-17", skip: [] },
      courseId: store.data.courses[0]!.id,
    },
  ]);
  expect(store.data.tronclassSync.classTimesPending).toEqual([102]);

  expect(lookupNotes(await check())).toEqual([]);
  today = "2026-09-28";
  expect((await check()).errors).toContainEqual({
    course: "線性代數",
    message: "查不到上課時間，請自己加進日曆",
  });
  expect(store.data.tronclassSync.classTimesPending).toEqual([]);
  await check();
  expect(queried).toEqual(["41005", "00309", "00309", "00309"]);

  expect(await store.undo()).toBe("TronClass 上課時間");
  expect(await store.undo()).toBe("TronClass 上課時間");
  expect(store.data.events).toEqual([]);
  expect(await store.undo()).toBe("TronClass 同步");
  expect(store.canUndo()).toBe(false);
});

test("下載所有資料 saves 教材 read-only and 作業 attachments, leaving video on TronClass and saying so; a second run fetches nothing", async () => {
  const { dir, check, download, requests } = await setup();
  await check();

  expect(await download("all")).toEqual({
    files: [
      { course: "資料結構", name: "ch1.pdf" },
      { course: "資料結構", name: "lab1.pdf" },
    ],
    skipped: [{ course: "資料結構", name: "lecture.mp4" }],
    errors: [{ course: "線性代數", message: "TronClass 請求失敗（HTTP 500）" }],
  });
  const material = path.join(dir, "AI日曆", "資料結構", "教材", "ch1.pdf");
  expect(await readFile(material, "utf8")).toBe("PDF");
  expect((await stat(material)).mode & 0o200).toBe(0);
  expect(
    await readFile(
      path.join(dir, "AI日曆", "資料結構", "作業", "Lab 1", "附件", "lab1.pdf"),
      "utf8",
    ),
  ).toBe("LAB");
  expect(requests).not.toContain("/api/uploads/802/blob");

  expect((await download("all")).files).toEqual([]);
  expect(requests.filter((r) => r.endsWith("/blob"))).toHaveLength(2);
});

test("下載教材 fetches only that course's 教材, not its 作業 attachments, reporting how far it is; a course not on TronClass is refused", async () => {
  const { store, check, download, downloadProgress, requests } = await setup();
  await check();
  const id = store.data.courses.find((c) => c.tronclassId === 101)!.id;

  expect((await download({ courseId: id })).files).toEqual([
    { course: "資料結構", name: "ch1.pdf" },
  ]);
  expect(requests.filter((r) => r.endsWith("/blob"))).toEqual([
    "/api/uploads/801/blob",
  ]);
  expect(downloadProgress).toEqual([
    { key: id, done: 0, total: 1 },
    { key: id, done: 1, total: 1 },
  ]);

  await store.change("unlink", (d) => {
    delete d.courses.find((c) => c.id === id)!.tronclassId;
  });
  await expect(download({ courseId: id })).rejects.toThrow(
    "這門課沒有連結 TronClass",
  );
});

test("downloads pressed together fetch a shared file once", async () => {
  const { store, check, download, requests } = await setup();
  await check();
  const id = store.data.courses.find((c) => c.tronclassId === 101)!.id;

  const [all, one] = await Promise.all([
    download("all"),
    download({ courseId: id }),
  ]);
  expect([...all.files, ...one.files].map((f) => f.name).sort()).toEqual([
    "ch1.pdf",
    "ch1.pdf",
    "lab1.pdf",
  ]);
  expect(requests.filter((r) => r === "/api/uploads/801/blob")).toHaveLength(1);
});

test("a file still in its folder is not fetched again; a deleted one is", async () => {
  const { dir, check, download, requests } = await setup();
  await check();
  await download("all");
  const material = path.join(dir, "AI日曆", "資料結構", "教材", "ch1.pdf");
  await chmod(material, 0o666);
  await rm(material);

  expect((await download("all")).files).toEqual([
    { course: "資料結構", name: "ch1.pdf" },
  ]);
  expect(await readFile(material, "utf8")).toBe("PDF");
  const blobs = requests.filter((r) => r.endsWith("/blob"));
  expect(blobs.filter((r) => r === "/api/uploads/801/blob")).toHaveLength(2);
  expect(blobs).toHaveLength(3);
});

test("uploads saved under another name (a second of the same name, characters Windows refuses) are found there next time", async () => {
  const { dir, check, download, requests } = await setup(() => ({
    "/api/courses/101/activities": () =>
      json({
        activities: [
          {
            type: "material",
            uploads: [
              { id: 801, name: "ch1.pdf", size: 3 },
              { id: 803, name: "ch1.pdf", size: 4 },
              { id: 804, name: "a?b.pdf", size: 3 },
            ],
          },
        ],
      }),
    "/api/uploads/803/blob": () => new Response("PDF2"),
    "/api/uploads/804/blob": () => new Response("A_B"),
  }));

  await check();
  expect((await download("all")).files.map((f) => f.name).sort()).toEqual([
    "a_b.pdf",
    "ch1 (2).pdf",
    "ch1.pdf",
    "lab1.pdf",
  ]);
  // Which of the two gets 「ch1.pdf」 depends on which download ends first.
  const read = (name: string) =>
    readFile(path.join(dir, "AI日曆", "資料結構", "教材", name), "utf8");
  expect([await read("ch1.pdf"), await read("ch1 (2).pdf")].sort()).toEqual([
    "PDF",
    "PDF2",
  ]);
  expect((await download("all")).files).toEqual([]);
  expect(requests.filter((r) => r.endsWith("/blob"))).toHaveLength(4);
});

test("a later upload under a name the folder already has is fetched beside it, 教材 or 附件", async () => {
  const uploads = [{ id: 801, name: "ch1.pdf", size: 3 }];
  const { check, download } = await setup(() => ({
    "/api/courses/101/activities": () =>
      json({ activities: [{ type: "material", uploads }] }),
    "/api/uploads/803/blob": () => new Response("PDF2"),
  }));
  await check();
  await download("all");
  uploads.push({ id: 803, name: "ch1.pdf", size: 4 });
  expect((await download("all")).files.map((f) => f.name)).toEqual([
    "ch1 (2).pdf",
  ]);
  expect((await download("all")).files).toEqual([]);
});

test("courses are read four at a time and files fetched three at a time", async () => {
  const ids = [201, 202, 203, 204, 205, 206];
  type Kind = "activities" | "blob";
  const limit = { activities: 4, blob: 3 };
  const total = { activities: ids.length, blob: ids.length * 2 };
  const started = { activities: 0, blob: 0 };
  const flight = { activities: 0, blob: 0 };
  const most = { activities: 0, blob: 0 };
  const held: Record<Kind, (() => void)[]> = { activities: [], blob: [] };
  // Each request is held until as many run as the limit allows (or the last ones have started),
  // so the overlap does not depend on timing. The timer only ends a hang if the limit is lower.
  const slow = (kind: Kind, res: () => Response) => async () => {
    started[kind]++;
    most[kind] = Math.max(most[kind], ++flight[kind]);
    await new Promise<void>((resolve) => {
      held[kind].push(resolve);
      if (flight[kind] >= limit[kind] || started[kind] === total[kind])
        for (const release of held[kind].splice(0)) release();
      else setTimeout(resolve, 1000);
    });
    flight[kind]--;
    return res();
  };
  const { check, download } = await setup(() => ({
    "/api/my-courses": () =>
      json({ courses: ids.map((id) => ({ id, name: `課 ${id}` })) }),
    ...(Object.fromEntries(
      ids.flatMap((id) => [
        [
          `/api/courses/${id}/activities`,
          slow("activities", () =>
            json({
              activities: [
                {
                  type: "material",
                  uploads: [
                    { id: id * 10, name: `${id}a.pdf` },
                    { id: id * 10 + 1, name: `${id}b.pdf` },
                  ],
                },
              ],
            }),
          ),
        ],
        ...[0, 1].map((k) => [
          `/api/uploads/${id * 10 + k}/blob`,
          slow("blob", () => new Response("x")),
        ]),
      ]),
    ) as Routes),
  }));

  await check();
  expect((await download("all")).files).toHaveLength(12);
  expect(most).toEqual({ activities: 4, blob: 3 });
});

test("after 復原 of 「TronClass 同步」 the next check brings the 課程 and 作業 back, under the clean name", async () => {
  const { store, check } = await setup(() => ({
    "/api/my-courses": () =>
      json({ courses: [{ id: 101, name: "1151-資料結構-41005" }] }),
  }));

  await check();
  expect(store.data.courses).toMatchObject([
    { name: "資料結構", folder: "資料結構", tronclassId: 101 },
  ]);
  await store.undo();
  expect(store.data.courses).toEqual([]);

  const again = await check();
  expect(again.newCourses).toEqual(["資料結構"]);
  expect(again.newAssignments).toEqual([
    { course: "資料結構", title: "Lab 1" },
  ]);
  expect(store.data.assignments).toHaveLength(1);
});

test("a 課程 and 作業 gone from the data (not by 刪除課程) while their folders stay are brought back into those folders, nothing fetched again", async () => {
  const { dir, store, check, download, requests } = await setup();
  await check();
  await download("all");
  await store.change("刪除", (d) => {
    d.courses = d.courses.filter((c) => c.tronclassId !== 101);
    d.assignments = [];
  });
  // Another 課程 now uses the folder 線性代數 left: the one brought back gets a new one.
  await store.change("改名", (d) => {
    const c = d.courses.find((x) => x.tronclassId === 102)!;
    c.name = "線代（舊）";
    delete c.tronclassId;
  });

  const again = await check();
  expect(again.newCourses).toEqual(["資料結構", "線性代數"]);
  expect((await download("all")).files).toEqual([]);
  expect(requests.filter((r) => r.endsWith("/blob"))).toHaveLength(2);
  expect(store.data.courses.map((c) => [c.tronclassId, c.folder])).toEqual([
    [undefined, "線性代數"],
    [101, "資料結構"],
    [102, "線性代數 (2)"],
  ]);
  expect(store.data.assignments).toMatchObject([
    { tronclassId: 401, folder: path.join("作業", "Lab 1") },
  ]);
  expect(
    await readFile(
      path.join(dir, "AI日曆", "資料結構", "作業", "Lab 1", "附件", "lab1.pdf"),
      "utf8",
    ),
  ).toBe("LAB");
});

test("a 課程 gone from the data (not by 刪除課程) with its 作業 and files comes back with its classes, 下載 fetches the files again; a 課程 still here does not get its deleted class 行程 back", async () => {
  const publicFetch: Fetch = (_url, init) => {
    if (!init?.method)
      return Promise.resolve(
        new Response('<input name="__RequestVerificationToken" value="t">'),
      );
    const code = new URLSearchParams(init.body as string).get("scr_selcode");
    return Promise.resolve(
      new Response(
        `<tr><td data-th="課程代碼">${code}</td><td data-th="時間地點">(一) 05-06 13102</td></tr>`,
      ),
    );
  };
  const { dir, store, check, download, requests } = await setup(
    () => ({
      "/api/my-courses": () =>
        json({
          courses: [
            { id: 101, name: "資料結構", course_code: "115_1_41005" },
            { id: 102, name: "線性代數", course_code: "115_1_00309" },
          ],
        }),
    }),
    { publicFetch },
  );
  expect((await check()).scheduledCourses).toEqual(["資料結構", "線性代數"]);

  const deleted = store.data.courses.find((c) => c.tronclassId === 101)!;
  await store.change("刪除", (d) => {
    d.courses = d.courses.filter((c) => c.id !== deleted.id);
    d.assignments = [];
    d.events = [];
  });
  await rm(path.join(dir, "AI日曆", "資料結構"), {
    recursive: true,
    force: true,
  });

  expect(await check()).toMatchObject({
    newCourses: ["資料結構"],
    newAssignments: [{ course: "資料結構", title: "Lab 1" }],
    scheduledCourses: ["資料結構"],
  });
  expect((await download("all")).files).toEqual([
    { course: "資料結構", name: "ch1.pdf" },
    { course: "資料結構", name: "lab1.pdf" },
  ]);
  const restored = store.data.courses.find((c) => c.tronclassId === 101)!;
  expect(store.data.events.map((e) => e.courseId)).toEqual([restored.id]);
  expect(store.data.assignments).toMatchObject([
    { courseId: restored.id, tronclassId: 401 },
  ]);
  expect(requests.filter((r) => r.endsWith("/blob"))).toHaveLength(2);
});

test("a 課程 the student deletes with 刪除課程 stays deleted", async () => {
  const { store, check } = await setup();
  await check();
  const gone = store.data.courses.find((c) => c.tronclassId === 101)!;
  await deleteCourses(store, [gone.id]);
  expect((await check()).newCourses).toEqual([]);
  expect(store.data.courses.map((c) => c.tronclassId)).toEqual([102]);
});

test("callers share one check, which stops only when every caller has stopped", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const { check } = await setup(() => ({
    "/api/my-courses": async () => {
      await held;
      return json({ courses: [] });
    },
  }));
  const a = new AbortController();
  const b = new AbortController();
  const first = check(a.signal);
  const second = check(b.signal);
  a.abort();
  await expect(first).rejects.toThrow("已停止");
  release();
  await expect(second).resolves.toMatchObject({ newCourses: [] });
});
