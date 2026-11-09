// @vitest-environment node
import { ToolError } from "./protocol";
import { parseIso, toIso } from "./iso";

describe("toIso", () => {
  it("formats an instant with the zone offset and no milliseconds", () => {
    expect(toIso(Date.parse("2026-11-12T06:00:00Z"), "Asia/Taipei")).toBe(
      "2026-11-12T14:00:00+08:00",
    );
  });

  it("crosses the date line of the zone", () => {
    expect(toIso(Date.parse("2026-11-12T16:30:00Z"), "Asia/Taipei")).toBe(
      "2026-11-13T00:30:00+08:00",
    );
  });
});

describe("parseIso", () => {
  it("parses a time with an offset", () => {
    expect(parseIso("2026-11-12T14:00:00+08:00")).toBe(
      Date.parse("2026-11-12T06:00:00Z"),
    );
    expect(parseIso("2026-11-12T14:00+08:00")).toBe(
      Date.parse("2026-11-12T06:00:00Z"),
    );
    expect(parseIso("2026-11-12T06:00:00Z")).toBe(
      Date.parse("2026-11-12T06:00:00Z"),
    );
  });

  it("rejects a time without an offset", () => {
    expect(() => parseIso("2026-11-12T14:00:00")).toThrow(
      new ToolError("時間需包含時區，例如 +08:00"),
    );
    expect(() => parseIso("2026-11-12T14:00")).toThrow(ToolError);
  });

  it("rejects text that is not a time", () => {
    expect(() => parseIso("tomorrow")).toThrow(ToolError);
    expect(() => parseIso("2026-13-45T14:00:00+08:00")).toThrow(ToolError);
  });
});
