import { occurrenceColor } from "./colors";

const data = {
  categories: [{ id: "k", name: "課程", color: "#4f7cff" }],
  courses: [{ id: "c", name: "微積分", color: "#ff0000", folder: "微積分" }],
};

test("a 行程 of a course takes the course color over its 類別", () => {
  expect(occurrenceColor(data, { categoryId: "k", courseId: "c" })).toBe(
    "#ff0000",
  );
});

test("other 行程 take their 類別 color, or grey without one", () => {
  expect(occurrenceColor(data, { categoryId: "k", courseId: null })).toBe(
    "#4f7cff",
  );
  expect(occurrenceColor(data, { categoryId: null, courseId: null })).toBe(
    "#8d999b",
  );
  expect(occurrenceColor(data, { categoryId: null, courseId: "gone" })).toBe(
    "#8d999b",
  );
});
