import {
  formatCourses,
  formatHomeworks,
  formatMaterials,
  formatTime,
  formatTodos,
  htmlToText,
  parseContentDispositionFilename,
  sanitizeDownloadName,
} from "./format";

test("htmlToText strips tags, decodes entities, and preserves line breaks", () => {
  expect(
    htmlToText(
      "<p>第一題 &amp; 第二題</p><ul><li>寫出步驟</li><li>附圖&nbsp;1</li></ul><script>evil()</script>",
    ),
  ).toBe("第一題 & 第二題\n- 寫出步驟\n- 附圖 1");
});

test("formatTime converts ISO UTC timestamps to Taiwan local time (UTC+8)", () => {
  expect(formatTime("2026-11-28T15:59:00Z")).toBe("2026-11-28 23:59");
  expect(formatTime("2026-11-28")).toBe("2026-11-28");
  expect(formatTime(null)).toBe("");
});

test("parseContentDispositionFilename decodes RFC 5987 UTF-8 and quoted filenames", () => {
  expect(
    parseContentDispositionFilename(
      "attachment; filename*=UTF-8''%E5%BE%AE%E7%A9%8D%E5%88%86%E8%AC%9B%E7%BE%A9.pdf",
    ),
  ).toBe("微積分講義.pdf");
  expect(
    parseContentDispositionFilename('attachment; filename="hw1.docx"'),
  ).toBe("hw1.docx");
});

test("sanitizeDownloadName removes Windows-illegal characters and path traversal", () => {
  expect(sanitizeDownloadName("../../ch1: intro?.pdf")).toBe("ch1_ intro_.pdf");
  expect(sanitizeDownloadName("CON.txt", "fallback")).toBe("fallback.txt");
});

test("formatCourses filters closed courses unless allSemesters is true", () => {
  const courses = [
    {
      id: 101,
      name: "微積分",
      is_closed: false,
      instructors: [{ name: "王老師" }],
      semester: { name: "上學期" },
    },
    { id: 99, name: "舊課程", is_closed: true },
  ];
  const activeOnly = formatCourses(courses);
  expect(activeOnly).toContain("微積分");
  expect(activeOnly).toContain("courseId: 101");
  expect(activeOnly).not.toContain("舊課程");

  const all = formatCourses(courses, { allSemesters: true });
  expect(all).toContain("微積分");
  expect(all).toContain("舊課程");
});

test("formatTodos, formatHomeworks, and formatMaterials include IDs and uploads", () => {
  expect(
    formatTodos([
      {
        id: 501,
        course_id: 101,
        course_name: "微積分",
        title: "作業一",
        type: "homework",
        end_time: "2026-12-01T15:59:00Z",
      },
    ]),
  ).toContain("2026-12-01 23:59");

  const hw = formatHomeworks([
    {
      id: 501,
      title: "作業一",
      end_time: "2026-12-01T15:59:00Z",
      submit_status: "unsubmitted",
      data: { description: "<p>解三題</p>" },
      uploads: [{ id: 888, name: "題目.pdf", size: 2048 }],
    },
  ]);
  expect(hw).toContain("activityId: 501");
  expect(hw).toContain("uploadId: 888");
  expect(hw).toContain("未繳交");

  const mats = formatMaterials(
    [{ id: 10, name: "第一章" }],
    [
      {
        id: 700,
        module_id: 10,
        type: "material",
        title: "週一投影片",
        uploads: [{ id: 901, reference_id: 902, name: "ch1.pptx", size: 1024 }],
      },
    ],
  );
  expect(mats).toContain("【第一章】");
  expect(mats).toContain("uploadId: 901");
  expect(mats).toContain("referenceId: 902");
});
