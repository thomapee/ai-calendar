import {
  chmod,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openTempStore } from "../actions/test-helpers";
import { realDisk } from "../courses";
import { createTronClassCheck, readNotices } from "./check";
import { createTronClass } from "./client";
import { createTronClassDownload } from "./download";
import { createCredentialStore } from "./credentials";
import type { TronClassProgress } from "../../shared/tronclass";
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
        { id: 101, name: "資料結構", is_closed: false },
        { id: 102, name: "線性代數", is_closed: false },
        { id: 99, name: "去年的課", is_closed: true },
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
  "/api/courses/101/bulletins": () =>
    json({ bulletins: [{ id: 7, title: "停課通知", content: "週三停課" }] }),
  "/api/courses/102/homework-activities": () => json({}, 500),
  "/api/alert/messages": () =>
    json({ messages: [{ id: 3, title: "新作業 Lab 1" }] }),
  "/api/uploads/801/blob": () => new Response("PDF"),
  "/api/uploads/901/blob": () => new Response("LAB"),
};

async function setup(
  extra: (book: string) => Routes = () => ({}),
  {
    baseUrl = "https://eclass.school.edu.tw",
    publicFetch,
    onProgress,
  }: {
    baseUrl?: string;
    publicFetch?: Fetch;
    onProgress?: (p: TronClassProgress) => void;
  } = {},
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tc-check-"));
  const book = path.join(dir, "tronclass-sync.json");
  const routes = { ...ROUTES, ...extra(book) };
  const requests: string[] = [];
  const transport: TronClassTransport = {
    fetch: (url) => {
      const { pathname } = new URL(url);
      requests.push(pathname);
      const route = routes[pathname];
      return Promise.resolve(route ? route() : json({}, 404));
    },
    probe: () => Promise.resolve({ id: 7, name: "林小明" }),
    login: () => Promise.resolve({ id: 7, name: "林小明" }),
    clearSession: () => Promise.resolve(),
  };
  const credentials = createCredentialStore(path.join(dir, "tc.json"), {
    available: () => Promise.resolve(true),
    encrypt: (t) => Promise.resolve(Buffer.from(t)),
    decrypt: (b) => Promise.resolve(b.toString()),
  });
  await credentials.set({
    baseUrl,
    username: "u",
    password: "p",
  });
  const store = await openTempStore();
  const disk = realDisk(path.join(dir, "AI日曆"));
  const tronclass = createTronClass({ credentials, transport });
  const download = createTronClassDownload({ tronclass, store, disk });
  const check = createTronClassCheck({
    tronclass,
    store,
    disk,
    file: book,
    publicFetch,
    onProgress,
  });
  return { dir, book, store, check, download, requests };
}

test("a check brings in courses, 作業 and notices as one undo entry, no files, and a second check repeats nothing", async () => {
  const { store, check, requests } = await setup();

  const first = await check();
  expect(first).toMatchObject({
    newCourses: ["資料結構", "線性代數"],
    newAssignments: [{ course: "資料結構", title: "Lab 1" }],
    notices: [
      { where: "資料結構", title: "停課通知", text: "週三停課" },
      { where: "學校", title: "新作業 Lab 1" },
    ],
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
  // Per course: homeworks and bulletins, nothing else.
  expect(
    requests.filter((r) => r.startsWith("/api/courses/101/")).sort(),
  ).toEqual([
    "/api/courses/101/bulletins",
    "/api/courses/101/homework-activities",
  ]);
  expect(requests.filter((r) => r.endsWith("/blob"))).toEqual([]);

  const second = await check();
  expect(second).toMatchObject({
    newCourses: [],
    newAssignments: [],
    notices: [],
  });
  expect(await store.undo()).toBe("TronClass 同步");
  expect(store.canUndo()).toBe(false);
});

test("at NCUE a check puts looked-up class times on the calendar in the same undo entry; a failed lookup is a note and is tried again", async () => {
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
    { baseUrl: "https://tronclass.ncue.edu.tw", publicFetch },
  );

  const first = await check();
  expect(first.scheduledCourses).toEqual(["資料結構"]);
  expect(first.errors).toContainEqual({
    course: "線性代數",
    message: "查不到上課時間",
  });
  expect(store.data.events).toMatchObject([
    {
      title: "資料結構",
      date: "2026-09-14",
      start: "13:10",
      end: "14:55",
      notes: "教室：13102",
      courseId: store.data.courses[0]!.id,
    },
  ]);

  expect((await check()).scheduledCourses).toEqual([]);
  expect(queried).toEqual(["41005", "00309", "00309"]);
  expect(await store.undo()).toBe("TronClass 同步");
  expect(store.canUndo()).toBe(false);
  expect(store.data.events).toEqual([]);
});

test("下載所有資料 saves 教材 read-only and 作業 attachments, skipping video; a second run fetches nothing", async () => {
  const { dir, check, download, requests } = await setup();
  await check();

  expect(await download("all")).toEqual({
    files: [
      { course: "資料結構", name: "ch1.pdf" },
      { course: "資料結構", name: "lab1.pdf" },
    ],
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

test("下載教材 and 下載作業 fetch only that course's 教材 or attachments; a course not on TronClass is refused", async () => {
  const { store, check, download, requests } = await setup();
  await check();
  const id = store.data.courses.find((c) => c.tronclassId === 101)!.id;

  expect((await download({ courseId: id, kind: "教材" })).files).toEqual([
    { course: "資料結構", name: "ch1.pdf" },
  ]);
  expect((await download({ courseId: id, kind: "作業" })).files).toEqual([
    { course: "資料結構", name: "lab1.pdf" },
  ]);
  expect(requests.filter((r) => r.endsWith("/blob"))).toEqual([
    "/api/uploads/801/blob",
    "/api/uploads/901/blob",
  ]);

  await store.change("unlink", (d) => {
    delete d.courses.find((c) => c.id === id)!.tronclassId;
  });
  await expect(download({ courseId: id, kind: "教材" })).rejects.toThrow(
    "這門課沒有連結 TronClass",
  );
});

test("downloads pressed together fetch a shared file once", async () => {
  const { store, check, download, requests } = await setup();
  await check();
  const id = store.data.courses.find((c) => c.tronclassId === 101)!.id;

  const [all, one] = await Promise.all([
    download("all"),
    download({ courseId: id, kind: "教材" }),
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

test("courses are read four at a time and files fetched three at a time; a check reports its progress", async () => {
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
  const progress: TronClassProgress[] = [];
  const { check, download } = await setup(
    () => ({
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
    }),
    { onProgress: (p) => progress.push(p) },
  );

  await check();
  expect(progress[0]).toEqual({ done: 0, total: 6 });
  expect(progress.at(-1)).toEqual({ done: 6, total: 6 });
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

test("a 課程 and 作業 deleted here while their folders stay are brought back into those folders, nothing fetched again", async () => {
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

test("after the student deletes a 課程 with its 作業 and files, a check brings them back and schedules its classes, 下載 fetches the files again; a 課程 still here does not get its deleted class 行程 back", async () => {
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
  const { dir, book, store, check, download, requests } = await setup(
    () => ({
      "/api/my-courses": () =>
        json({
          courses: [
            { id: 101, name: "資料結構", course_code: "115_1_41005" },
            { id: 102, name: "線性代數", course_code: "115_1_00309" },
          ],
        }),
    }),
    { baseUrl: "https://tronclass.ncue.edu.tw", publicFetch },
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
  // An older bookkeeping file's other fields are ignored.
  const saved = JSON.parse(await readFile(book, "utf8")) as object;
  await writeFile(
    book,
    JSON.stringify({ ...saved, uploads: [801, 901], courses: [101] }),
  );

  expect(await check()).toMatchObject({
    newCourses: ["資料結構"],
    newAssignments: [{ course: "資料結構", title: "Lab 1" }],
    scheduledCourses: ["資料結構"],
    notices: [],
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
  expect(
    Object.keys(JSON.parse(await readFile(book, "utf8")) as object),
  ).toEqual(["notices", "sources", "recent"]);
});

test("the 通知 page keeps every notice read, newest first, also once it is no longer new", async () => {
  const { book, check } = await setup(() => ({
    "/api/courses/101/bulletins": () =>
      json({
        bulletins: [
          {
            id: 7,
            title: "停課通知",
            content: "週三停課",
            created_at: "2026-11-20T01:00:00Z",
          },
          {
            id: 8,
            title: "期中考",
            content: "",
            created_at: "2026-11-25T01:00:00Z",
          },
        ],
      }),
  }));
  expect(await readNotices(book)).toEqual([]);

  await check();
  const first = await readNotices(book);
  expect(first.map((n) => [n.where, n.title])).toEqual([
    ["資料結構", "期中考"],
    ["資料結構", "停課通知"],
    ["學校", "新作業 Lab 1"],
  ]);
  expect((await check()).notices).toEqual([]);
  expect(await readNotices(book)).toEqual(first);
});
