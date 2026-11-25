import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addAssignment, addCourse } from "../../actions";
import { openTempStore } from "../../actions/test-helpers";
import { realDisk } from "../../courses";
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

test("tronclass_overview and tronclass_course delegate to the TronClass client", async () => {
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
      check: () => Promise.reject(new Error("unused")),
    },
    store,
    defaultRoot: () => root,
  });

  expect(await runTool(tools, "tronclass_overview", {})).toContain("1 門");
  expect(overview).toHaveBeenCalledWith("courses", {
    allSemesters: undefined,
    signal: undefined,
  });

  expect(
    await runTool(tools, "tronclass_course", {
      courseId: 101,
      section: "homeworks",
    }),
  ).toContain("2 份");
  expect(course).toHaveBeenCalledWith(101, "homeworks", {
    activityId: undefined,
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
      check: () => Promise.reject(new Error("unused")),
    },
    store,
    defaultRoot: () => root,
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

test("tronclass_check runs 檢查 TronClass and returns its summary as text", async () => {
  const store = await openTempStore();
  const check = vi.fn(() =>
    Promise.resolve({
      newCourses: ["微積分"],
      linkedCourses: [],
      newAssignments: [{ course: "微積分", title: "作業一" }],
      updatedAssignments: [],
      submitted: [],
      scheduledCourses: [],
      files: [{ course: "微積分", name: "ch1.pdf" }],
      notices: [{ where: "學校", title: "停課", time: "", text: "" }],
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
      check,
    },
    store,
    defaultRoot: () => "",
  });
  const out = await runTool(tools, "tronclass_check", {});
  expect(check).toHaveBeenCalledOnce();
  expect(out).toContain("新增課程：微積分");
  expect(out).toContain("新增作業：微積分：作業一");
  expect(out).toContain("下載檔案：微積分／ch1.pdf");
  expect(out).toContain("- [學校] 停課");
  expect(out).toContain("無法讀取 線性代數：TronClass 請求失敗（HTTP 500）");
});
