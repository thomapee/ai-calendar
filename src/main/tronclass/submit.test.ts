import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addAssignment, addCourse } from "../actions";
import { openTempStore } from "../actions/test-helpers";
import { folderOf, realDisk } from "../courses";
import { createTronClass } from "./client";
import { createCredentialStore } from "./credentials";
import type { TronClassTransport } from "./electron-session";
import { createTronClassSubmit } from "./submit";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

type Call = { method: string; url: string; body: unknown };

async function client(submitStatus = 200) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tc-submit-"));
  const calls: Call[] = [];
  let nextId = 70;
  const transport: TronClassTransport = {
    fetch: (url, init) => {
      const method = init?.method ?? "GET";
      const body: unknown =
        typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
      calls.push({ method, url, body });
      const { pathname } = new URL(url);
      if (pathname === "/api/uploads" && method === "POST") {
        const id = nextId++;
        return Promise.resolve(
          json({ id, upload_url: `https://storage.example.com/put/${id}` }),
        );
      }
      if (pathname.endsWith("/uploaded")) return Promise.resolve(json({}));
      if (pathname.endsWith("/submissions"))
        return Promise.resolve(
          json(submitStatus === 200 ? {} : { message: "已截止" }, submitStatus),
        );
      return Promise.resolve(json({}, 404));
    },
    probe: () => Promise.resolve(true),
    login: () => Promise.resolve(),
    clearSession: () => Promise.resolve(),
  };
  const storage = vi.fn((url: string, init?: RequestInit) => {
    const file = (init?.body as FormData).get("file") as File;
    calls.push({ method: init?.method ?? "GET", url, body: file.name });
    return Promise.resolve(new Response(null, { status: 200 }));
  });
  const credentials = createCredentialStore(path.join(dir, "tc.json"), {
    available: () => Promise.resolve(true),
    encrypt: (t) => Promise.resolve(Buffer.from(t)),
    decrypt: (b) => Promise.resolve(b.toString()),
  });
  await credentials.set({
    username: "u",
    password: "p",
  });
  const tc = createTronClass({ credentials, transport, upload: storage });
  return { dir, tc, calls };
}

test("submitHomework uploads each file, marks it uploaded, then submits the upload ids as TronClass's web page does", async () => {
  const { dir, tc, calls } = await client();
  const file = path.join(dir, "報告.docx");
  await writeFile(file, "DOCX");

  await tc.submitHomework({
    activityId: 401,
    files: [{ path: file, name: "報告.docx", size: 4 }],
    comment: "請查收",
  });

  const site = "https://tronclass.ncue.edu.tw";
  expect(calls).toEqual([
    {
      method: "POST",
      url: `${site}/api/uploads`,
      body: {
        name: "報告.docx",
        size: 4,
        parent_type: null,
        parent_id: 0,
        is_scorm: false,
        is_wmpkg: false,
        source: "",
        is_marked_attachment: false,
        embed_material_type: "",
      },
    },
    // The file goes to TronClass's storage URL without the session.
    {
      method: "PUT",
      url: "https://storage.example.com/put/70",
      body: "報告.docx",
    },
    { method: "PUT", url: `${site}/api/uploads/70/uploaded`, body: undefined },
    {
      method: "POST",
      url: `${site}/api/course/activities/401/submissions`,
      body: {
        comment: "請查收",
        uploads: [70],
        slides: [],
        is_draft: false,
        mode: "normal",
        other_resources: [],
        uploads_in_rich_text: [],
      },
    },
  ]);
});

test("a refused submission says why, once, without trying another way", async () => {
  const { tc, calls } = await client(403);
  await expect(
    tc.submitHomework({ activityId: 401, files: [], comment: "只有留言" }),
  ).rejects.toThrow("可能已過截止時間或不開放繳交");
  const failed = await client(500);
  await expect(
    failed.tc.submitHomework({ activityId: 401, files: [], comment: "x" }),
  ).rejects.toThrow("已截止");
  expect(calls.filter((c) => c.url.endsWith("/submissions"))).toHaveLength(1);
});

async function local() {
  const store = await openTempStore();
  const root = await mkdtemp(path.join(os.tmpdir(), "tc-submit-ws-"));
  const disk = realDisk(root);
  const courseId = await addCourse(store, { name: "資料結構" }, disk);
  const id = await addAssignment(store, courseId, { title: "Lab 1" }, disk);
  await store.change("link", (d) => {
    d.assignments[0]!.tronclassId = 401;
  });
  const out = folderOf(store.data, root, "產出", id)!;
  await mkdir(out, { recursive: true });
  return { store, root, id, out };
}

test("only files inside the 作業's 產出 are sent; success marks it 已繳交 as one undo entry", async () => {
  const { store, root, id, out } = await local();
  await writeFile(path.join(out, "lab1.py"), "print(1)");
  const outside = path.join(root, "外面");
  await mkdir(outside);
  // A junction inside 產出 that leads outside it.
  await symlink(outside, path.join(out, "捷徑"), "junction");
  const submitHomework = vi.fn(() => Promise.resolve());
  const submit = createTronClassSubmit({
    tronclass: { submitHomework },
    store,
    defaultRoot: root,
  });

  await expect(
    submit({ assignmentId: id, files: ["捷徑"], comment: "" }),
  ).rejects.toThrow("只能繳交這份作業「產出」資料夾裡的檔案");
  // A path instead of a name, or nothing at all, as the AI might send.
  for (const files of [["../../../../外面"], ["./lab1.py"], []])
    await expect(
      submit({ assignmentId: id, files, comment: " " }),
    ).rejects.toThrow("要繳交「產出」資料夾裡的檔名，或寫一段留言");
  expect(submitHomework).not.toHaveBeenCalled();
  expect(store.data.assignments[0]!.status).toBe("未完成");

  expect(
    await submit({ assignmentId: id, files: ["lab1.py"], comment: "" }),
  ).toBe("已繳交到 TronClass：lab1.py");
  expect(submitHomework).toHaveBeenCalledWith(
    expect.objectContaining({
      activityId: 401,
      files: [
        {
          path: await realpath(path.join(out, "lab1.py")),
          name: "lab1.py",
          size: 8,
        },
      ],
    }),
  );
  expect(store.data.assignments[0]!.status).toBe("已繳交");
  expect(await store.undo()).toBe("標成已繳交");
});
