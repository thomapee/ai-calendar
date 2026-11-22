import { defaultRootName } from "./root";

describe("defaultRootName", () => {
  it("keeps the installed app's folder apart from the dev one", () => {
    expect(defaultRootName(true)).toBe("AI日曆");
    expect(defaultRootName(false)).toBe("AI日曆-dev");
  });
});
