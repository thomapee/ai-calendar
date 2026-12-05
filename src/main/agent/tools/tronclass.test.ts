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

test("tronclass_download runs the same 下載 as the buttons: one course's 教材, or everything", async () => {
  const store = await openTempStore();
  const download = vi.fn((input: "all" | { courseId: string }) =>
    Promise.resolve(
      input === "all"
        ? { files: [], skipped: [], errors: [] }
        : {
            files: [{ course: "微積分", name: "ch1.pdf" }],
            skipped: [{ course: "微積分", name: "第一週.mp4" }],
            errors: [{ course: "微積分", message: "老師沒有開放下載" }],
          },
    ),
  );
  const tools = tronclassTools({
    tronclass: {
      download,
      submitHomework: vi.fn(),
      check: () => Promise.reject(new Error("unused")),
    },
    store,
    defaultRoot: () => "",
    confirmSubmit: () => Promise.resolve(true),
  });
  const one = await runTool(tools, "tronclass_download", { courseId: "c1" });
  expect(download).toHaveBeenLastCalledWith({ courseId: "c1" }, undefined);
  expect(one).toContain("已下載：微積分／ch1.pdf");
  expect(one).toContain("微積分：老師沒有開放下載");
  expect(one).toContain(
    "留在 TronClass 沒下載（影音或超過 200 MB）：微積分／第一週.mp4",
  );
  expect(await runTool(tools, "tronclass_download", {})).toContain(
    "沒有新的檔案",
  );
  expect(download).toHaveBeenLastCalledWith("all", undefined);
});

test("tronclass_check runs 重新整理作業 and returns its summary as text", async () => {
  const store = await openTempStore();
  const check = vi.fn(() =>
    Promise.resolve({
      newCourses: ["微積分"],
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
      download: vi.fn(),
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
      download: () => Promise.reject(new Error("unused")),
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
