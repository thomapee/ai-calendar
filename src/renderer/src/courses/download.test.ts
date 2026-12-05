import { downloadError } from "./download";

test("only a failed 下載 has a message, naming the first failure", () => {
  expect(
    downloadError({
      files: [{ course: "微積分", name: "a.pdf" }],
      skipped: [],
      errors: [],
    }),
  ).toBeNull();
  expect(
    downloadError({
      files: [],
      skipped: [],
      errors: [
        { course: "微積分", message: "讀取失敗" },
        { course: "英文", message: "讀取失敗" },
      ],
    }),
  ).toBe("下載失敗：微積分：讀取失敗等 2 項");
});
