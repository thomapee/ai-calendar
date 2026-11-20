// @vitest-environment node
import { describe, expect, it } from "vitest";
import { BLOCK_CAP, INVISIBLE, showText } from "./show-text";

describe("showText", () => {
  it("shows bidi, zero-width and control characters as ‹U+XXXX›", () => {
    const { text } = showText(
      "echo \u202Eevil\u200B\u0007\u2066x\uFEFF\u061C",
      BLOCK_CAP,
      true,
    );
    for (const code of ["202E", "200B", "0007", "2066", "FEFF", "061C"])
      expect(text).toContain(`‹U+${code}›`);
    expect(text).not.toMatch(INVISIBLE);
  });

  it("keeps newline and tab only when multiline", () => {
    expect(showText("a\n\tb", BLOCK_CAP, true).text).toBe("a\n\tb");
    expect(showText("a\n\tb", BLOCK_CAP, false).text).toBe(
      "a‹U+000A›‹U+0009›b",
    );
  });

  it("shows leading and trailing whitespace", () => {
    expect(showText("  rm x \n", BLOCK_CAP, true).text).toBe(
      "‹U+0020›‹U+0020›rm x‹U+0020›‹U+000A›",
    );
  });

  it("cuts at the cap and says so", () => {
    expect(BLOCK_CAP).toBe(2000);
    expect(showText("a".repeat(2000), BLOCK_CAP, true)).toEqual({
      text: "a".repeat(2000),
      cut: false,
    });
    const cut = showText("a".repeat(2001), BLOCK_CAP, true);
    expect(cut.cut).toBe(true);
    expect(cut.text).toHaveLength(2000);
    // Escapes count toward the cap, so a short invisible-heavy text can be cut too.
    expect(showText("\u200B".repeat(300), BLOCK_CAP, true).cut).toBe(true);
  });
});
