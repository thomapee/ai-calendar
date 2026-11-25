import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openTempStore } from "../actions/test-helpers";
import { realDisk } from "../courses";
import { createTronClassCheck } from "./check";
import { createTronClass } from "./client";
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
  const check = createTronClassCheck({
    tronclass: createTronClass({ credentials, transport }),
    store,
    disk,
    file: book,
    publicFetch,
    onProgress,
  });
  return { dir, book, store, check, requests };
}

test("a check brings in courses, 作業, files and notices as one undo entry, and a second check repeats nothing", async () => {
  const { dir, store, check, requests } = await setup();

  const first = await check();
  expect(first).toMatchObject({
    newCourses: ["資料結構", "線性代數"],
    newAssignments: [{ course: "資料結構", title: "Lab 1" }],
    files: [
      { course: "資料結構", name: "ch1.pdf" },
      { course: "資料結構", name: "lab1.pdf" },
    ],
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
  expect(requests).not.toContain("/api/courses/99/homework-activities");
  // Per course: homeworks, activities and bulletins, nothing else.
  expect(
    requests.filter((r) => r.startsWith("/api/courses/101/")).sort(),
  ).toEqual([
    "/api/courses/101/activities",
    "/api/courses/101/bulletins",
    "/api/courses/101/homework-activities",
  ]);

  const second = await check();
  expect(second).toMatchObject({
    newCourses: [],
    newAssignments: [],
    files: [],
    notices: [],
  });
  expect(requests.filter((r) => r.endsWith("/blob"))).toHaveLength(2);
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

test("a file already in its folder with the same name and size is recorded, not downloaded again", async () => {
  const { book, check, requests } = await setup();
  await check();
  // The bookkeeping lost its uploads, as when an earlier check was cut short.
  const saved = JSON.parse(await readFile(book, "utf8")) as {
    uploads: number[];
  };
  await writeFile(book, JSON.stringify({ ...saved, uploads: [] }));

  expect((await check()).files).toEqual([]);
  expect(requests.filter((r) => r.endsWith("/blob"))).toHaveLength(2);
  const again = JSON.parse(await readFile(book, "utf8")) as {
    uploads: number[];
  };
  expect(again.uploads.sort()).toEqual([801, 901]);
});

test("a check stopped mid-way has already recorded the files it fetched", async () => {
  const stop = new AbortController();
  let bookDuring: unknown = null;
  const { check } = await setup((book) => ({
    // Fetched alongside 801: stops once 801 is recorded.
    "/api/uploads/901/blob": async () => {
      for (let i = 0; i < 100; i++) {
        bookDuring = await readFile(book, "utf8")
          .then((t) => JSON.parse(t) as unknown)
          .catch(() => null);
        if (JSON.stringify(bookDuring).includes("801")) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      stop.abort();
      throw new Error("aborted");
    },
  }));

  await expect(check(stop.signal)).rejects.toThrow();
  expect(bookDuring).toMatchObject({ uploads: [801] });
});

test("courses are read four at a time and files fetched three at a time, with progress; every fetched file is recorded", async () => {
  const flight = { activities: 0, blob: 0 };
  const most = { activities: 0, blob: 0 };
  const slow = (kind: keyof typeof flight, res: () => Response) => async () => {
    most[kind] = Math.max(most[kind], ++flight[kind]);
    await new Promise((r) => setTimeout(r, 5));
    flight[kind]--;
    return res();
  };
  const ids = [201, 202, 203, 204, 205, 206];
  const progress: TronClassProgress[] = [];
  const { book, check } = await setup(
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

  expect((await check()).files).toHaveLength(12);
  expect(most).toEqual({ activities: 4, blob: 3 });
  const saved = JSON.parse(await readFile(book, "utf8")) as {
    uploads: number[];
  };
  expect(saved.uploads.sort()).toEqual(
    ids.flatMap((id) => [id * 10, id * 10 + 1]),
  );
  expect(progress[0]).toEqual({ phase: "讀取", done: 0, total: 6 });
  expect(progress).toContainEqual({ phase: "讀取", done: 6, total: 6 });
  expect(progress).toContainEqual({ phase: "下載", done: 0, total: 12 });
  expect(progress.at(-1)).toEqual({ phase: "下載", done: 12, total: 12 });
});

test("after 復原 of 「TronClass 同步」 the next check brings the 課程 and 作業 back, under the clean name", async () => {
  const { dir, store, check } = await setup(() => ({
    "/api/my-courses": () =>
      json({ courses: [{ id: 101, name: "1151-資料結構-41005" }] }),
  }));

  await check();
  expect(store.data.courses).toMatchObject([
    { name: "資料結構", folder: "資料結構", tronclassId: 101 },
  ]);
  await store.undo();
  expect(store.data.courses).toEqual([]);
  expect(store.data.tronclassSync.courses).toEqual([]);

  const again = await check();
  expect(again.newCourses).toEqual(["資料結構"]);
  expect(again.newAssignments).toEqual([
    { course: "資料結構", title: "Lab 1" },
  ]);
  expect(store.data.assignments).toHaveLength(1);
  const material = path.join(dir, "AI日曆", "資料結構", "教材", "ch1.pdf");
  expect(await readFile(material, "utf8")).toBe("PDF");
});

test("what an older bookkeeping file holds is carried into the data and kept in the file: a 課程 deleted before is not re-created, also after 復原", async () => {
  const { book, store, check } = await setup();
  await writeFile(
    book,
    JSON.stringify({
      courses: [102],
      homeworks: {},
      uploads: [],
      notices: [],
      sources: [],
      scheduled: [],
    }),
  );

  expect((await check()).newCourses).toEqual(["資料結構"]);
  expect(store.data.tronclassSync.courses).toEqual([102, 101]);
  expect(JSON.parse(await readFile(book, "utf8"))).toMatchObject({
    courses: [102],
  });
  await store.undo();
  expect((await check()).newCourses).toEqual(["資料結構"]);
  expect(store.data.courses.map((c) => c.tronclassId)).toEqual([101]);
});
