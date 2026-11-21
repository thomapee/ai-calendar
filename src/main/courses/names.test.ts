import { folderName, uniqueName } from "./names";

test("folderName keeps ordinary names", () => {
  expect(folderName("微積分")).toBe("微積分");
});

test("folderName replaces characters Windows refuses", () => {
  expect(folderName("a/b:c?")).toBe("a_b_c_");
  expect(folderName('x<y>z"|*')).toBe("x_y_z___");
  expect(folderName("a\\b")).toBe("a_b");
  expect(folderName("tab\there")).toBe("tab_here");
});

test("folderName strips trailing dots and spaces", () => {
  expect(folderName("報告. ")).toBe("報告");
});

test("folderName escapes reserved device names, with or without an extension", () => {
  expect(folderName("CON")).toBe("CON_");
  expect(folderName("com1.txt")).toBe("com1_.txt");
  expect(folderName("lpt9")).toBe("lpt9_");
  expect(folderName("CONSOLE")).toBe("CONSOLE");
});

test("folderName never returns an empty name", () => {
  expect(folderName("...")).toBe("_");
  expect(folderName("   ")).toBe("_");
});

test("uniqueName numbers a taken name, ignoring case", () => {
  expect(uniqueName("微積分", ["微積分", "微積分 (2)"])).toBe("微積分 (3)");
  expect(uniqueName("Calc", ["calc"])).toBe("Calc (2)");
  expect(uniqueName("x", [])).toBe("x");
});

test("folderName caps long names so paths stay usable", () => {
  const long = "報".repeat(300);
  expect(folderName(long)).toHaveLength(100);
});
