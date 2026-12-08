import type { Data } from "../../../shared/types";
import { fullId, shortId } from "./codes";

const data = (ids: string[]) =>
  ({
    courses: ids.map((id) => ({ id })),
    assignments: [],
    events: [],
  }) as unknown as Data;

test("a short id is four characters, longer only where another id starts the same", () => {
  const d = data([
    "16e57334-4ff9-48d6-b544-03841fee09fb",
    "16e5a000-0000-4000-8000-000000000000",
    "be1a125f-6d90-4a79-9e5b-59869dadb2ff",
  ]);
  expect(shortId(d, "16e57334-4ff9-48d6-b544-03841fee09fb")).toBe("16e57");
  expect(shortId(d, "16e5a000-0000-4000-8000-000000000000")).toBe("16e5a");
  expect(shortId(d, "be1a125f-6d90-4a79-9e5b-59869dadb2ff")).toBe("be1a");
});

test("a tool takes a short id, a longer start or the whole id", () => {
  const whole = "be1a125f-6d90-4a79-9e5b-59869dadb2ff";
  const d = data([whole, "16e57334-4ff9-48d6-b544-03841fee09fb"]);
  expect(fullId(d, "be1a")).toBe(whole);
  expect(fullId(d, "BE1A125F-6d")).toBe(whole);
  expect(fullId(d, whole)).toBe(whole);
});

test("an id that stands for nothing comes back as given, one that stands for two is refused", () => {
  const d = data([
    "16e57334-4ff9-48d6-b544-03841fee09fb",
    "16e5a000-0000-4000-8000-000000000000",
  ]);
  expect(fullId(d, "nope")).toBe("nope");
  expect(() => fullId(d, "16e5")).toThrow("不只對到一個");
});
