import { mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openTempStore } from "../actions/test-helpers";
import { realDisk } from "../courses";
import { createTronClassCheck } from "./check";
import { createTronClass } from "./client";
import { createCredentialStore } from "./credentials";
import type { TronClassTransport } from "./electron-session";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const ROUTES: Record<string, () => Response> = {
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

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tc-check-"));
  const requests: string[] = [];
  const transport: TronClassTransport = {
    fetch: (url) => {
      const { pathname } = new URL(url);
      requests.push(pathname);
      const route = ROUTES[pathname];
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
    baseUrl: "https://eclass.school.edu.tw",
    username: "u",
    password: "p",
  });
  const store = await openTempStore();
  const disk = realDisk(path.join(dir, "AI日曆"));
  const check = createTronClassCheck({
    tronclass: createTronClass({ credentials, transport }),
    store,
    disk,
    file: path.join(dir, "tronclass-sync.json"),
  });
  return { dir, store, check, requests };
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
