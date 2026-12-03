import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addAssignment, addCourse } from "../../actions";
import { openTempStore } from "../../actions/test-helpers";
import { folderOf, realDisk } from "../../courses";
import { tronclassTools } from "./tronclass";

async function runTool(
  tools: ReturnType<typeof tronclassTools>,
  name: string,
  params: Record<string, unknown>,
) {
  const tool = tools.find((t) => t.name === name)!;
  const res = await tool.execute(
    "call-1",
    params,
    undefined,
    undefined,
    {} as never,
  );
  const first = res.content[0];
  return first?.type === "text" ? first.text : "";
}

test("tronclass_read reads the overview without a courseId and a course section with one", async () => {
  const store = await openTempStore();
  const root = await mkdtemp(path.join(os.tmpdir(), "tc-tools-"));
  const overview = vi.fn(() => Promise.resolve("TronClass 課程（1 門）"));
  const course = vi.fn(() => Promise.resolve("作業（2 份）"));
  const downloadFile = vi.fn();

  const tools = tronclassTools({
    tronclass: {
      overview,
      course,
      downloadFile,
      submitHomework: vi.fn(),
      check: () => Promise.reject(new Error("unused")),
    },
    store,
    defaultRoot: () => root,
    confirmSubmit: () => Promise.resolve(true),
  });

  expect(await runTool(tools, "tronclass_read", {})).toContain("1 門");
  expect(overview).toHaveBeenCalledWith("courses", {
    allSemesters: undefined,
    signal: undefined,
  });

  expect(
    await runTool(tools, "tronclass_read", {
      courseId: 101,
      section: "homeworks",
    }),
  ).toContain("2 份");
  expect(course).toHaveBeenCalledWith(101, "homeworks", {
    activityId: undefined,
    signal: undefined,
  });

  await runTool(tools, "tronclass_read", { section: "todos" });
  expect(overview).toHaveBeenLastCalledWith("todos", {
    allSemesters: undefined,
    signal: undefined,
  });
});

test("tronclass_download resolves 教材 (read-only) and 附件 folders and refuses unknown ids", async () => {
  const store = await openTempStore();
  const root = await mkdtemp(path.join(os.tmpdir(), "tc-tools-"));
  const disk = realDisk(root);
  const courseId = await addCourse(store, { name: "微積分" }, disk);
  const assignmentId = await addAssignment(
    store,
    courseId,
    { title: "作業一" },
    disk,
  );

  const downloadFile = vi.fn(
    (opts: { destDir: string; fileName?: string; readOnly?: boolean }) =>
      Promise.resolve({
        path: path.join(opts.destDir, opts.fileName ?? "ch1.pdf"),
        name: opts.fileName ?? "ch1.pdf",
        size: 100,
      }),
  );

  const tools = tronclassTools({
    tronclass: {
      overview: () => Promise.resolve(""),
      course: () => Promise.resolve(""),
      downloadFile,
      submitHomework: vi.fn(),
      check: () => Promise.reject(new Error("unused")),
    },
    store,
    defaultRoot: () => root,
    confirmSubmit: () => Promise.resolve(true),
  });

  const matOut = await runTool(tools, "tronclass_download", {
    uploadId: 801,
    target: "教材",
    targetId: courseId,
  });
  expect(matOut).toContain("已下載到教材：ch1.pdf");
  expect(downloadFile).toHaveBeenLastCalledWith(
    expect.objectContaining({
      uploadId: 801,
      destDir: path.join(root, "微積分", "教材"),
      readOnly: true,
    }),
  );

  const attOut = await runTool(tools, "tronclass_download", {
    uploadId: 901,
    target: "附件",
    targetId: assignmentId,
    fileName: "題目.pdf",
  });
  expect(attOut).toContain("已下載到附件：題目.pdf");
  expect(downloadFile).toHaveBeenLastCalledWith(
    expect.objectContaining({
      uploadId: 901,
      destDir: path.join(root, "微積分", "作業", "作業一", "附件"),
      readOnly: false,
      fileName: "題目.pdf",
    }),
  );

  await expect(
    runTool(tools, "tronclass_download", {
      uploadId: 901,
      target: "教材",
      targetId: "missing",
    }),
  ).rejects.toThrow("找不到這個課程");
});

test("tronclass_check runs 重新整理作業 and returns its summary as text", async () => {
  const store = await openTempStore();
  const check = vi.fn(() =>
    Promise.resolve({
      newCourses: ["微積分"],
      linkedCourses: [],
      newAssignments: [{ course: "微積分", title: "作業一" }],
      updatedAssignments: [],
      submitted: [],
      scheduledCourses: [],
      errors: [
        { course: "線性代數", message: "TronClass 請求失敗（HTTP 500）" },
      ],
    }),
  );
  const tools = tronclassTools({
    tronclass: {
      overview: () => Promise.resolve(""),
      course: () => Promise.resolve(""),
      downloadFile: vi.fn(),
      submitHomework: vi.fn(),
      check,
    },
    store,
    defaultRoot: () => "",
    confirmSubmit: () => Promise.resolve(true),
  });
  const out = await runTool(tools, "tronclass_check", {});
  expect(check).toHaveBeenCalledOnce();
  expect(out).toContain("新增課程：微積分");
  expect(out).toContain("新增作業：微積分：作業一");
  expect(out).toContain("無法讀取 線性代數：TronClass 請求失敗（HTTP 500）");
});

test("tronclass_submit hands in 產出 files through 繳交到 TronClass and refuses others", async () => {
  const store = await openTempStore();
  const root = await mkdtemp(path.join(os.tmpdir(), "tc-tools-"));
  const disk = realDisk(root);
  const courseId = await addCourse(store, { name: "微積分" }, disk);
  const assignmentId = await addAssignment(
    store,
    courseId,
    { title: "作業一" },
    disk,
  );
  await store.change("link", (d) => {
    d.assignments.find((a) => a.id === assignmentId)!.tronclassId = 401;
  });
  const out = folderOf(store.data, root, "產出", assignmentId)!;
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "報告.docx"), "DOCX");
  await writeFile(path.join(root, "secret.txt"), "x");

  const submitHomework = vi.fn(() => Promise.resolve());
  const confirmSubmit = vi
    .fn<(r: object) => Promise<boolean>>()
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true);
  const tools = tronclassTools({
    tronclass: {
      overview: () => Promise.resolve(""),
      course: () => Promise.resolve(""),
      downloadFile: vi.fn(),
      submitHomework,
      check: () => Promise.reject(new Error("unused")),
    },
    store,
    defaultRoot: () => root,
    confirmSubmit,
  });

  await expect(
    runTool(tools, "tronclass_submit", {
      assignmentId,
      files: [path.relative(out, path.join(root, "secret.txt"))],
    }),
  ).rejects.toThrow("要繳交「產出」資料夾裡的檔名，或寫一段留言");
  expect(submitHomework).not.toHaveBeenCalled();
  expect(confirmSubmit).not.toHaveBeenCalled();

  const ask = { assignmentId, files: ["報告.docx"], comment: " 請查收 " };
  await expect(runTool(tools, "tronclass_submit", ask)).rejects.toThrow(
    "學生沒有按「確認繳交」，沒有繳交",
  );
  expect(submitHomework).not.toHaveBeenCalled();
  expect(confirmSubmit.mock.lastCall?.[0]).toMatchObject({
    files: ["報告.docx"],
    comment: "請查收",
  });

  expect(
    await runTool(tools, "tronclass_submit", {
      assignmentId,
      files: ["報告.docx"],
      comment: " 請查收 ",
    }),
  ).toBe("已繳交到 TronClass：報告.docx");
  expect(submitHomework).toHaveBeenCalledWith({
    activityId: 401,
    files: [{ path: path.join(out, "報告.docx"), name: "報告.docx", size: 4 }],
    comment: "請查收",
    signal: undefined,
  });
  expect(
    store.data.assignments.find((a) => a.id === assignmentId)!.status,
  ).toBe("已繳交");
});
