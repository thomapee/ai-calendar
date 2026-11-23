import { SessionManager } from "@earendil-works/pi-coding-agent";
import { contextBlock, withContext } from "./context";
import { defaultData } from "../store";
import { buildItems, createAttachmentCache } from "./view";

// The main process must not block on the disk each time the view is built.
const sync = vi.hoisted(() => ({
  statSync: vi.fn(),
  readFileSync: vi.fn(),
  existsSync: vi.fn(),
}));
vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...sync,
}));

it("builds the view without any synchronous file access", () => {
  const m = SessionManager.inMemory("C:\\");
  const block = contextBlock(defaultData(), "C:/x", {}, new Date(), [
    "C:/a/截圖.png",
  ]);
  m.appendMessage({
    role: "user",
    content: withContext(block, "看"),
    timestamp: Date.now(),
  } as never);
  Object.values(sync).forEach((fn) => fn.mockClear());
  const cache = createAttachmentCache(() => null);
  const items = buildItems(m, { running: false, attachments: cache.lookup });
  expect(items[0]).toMatchObject({ attachments: [{ name: "截圖.png" }] });
  for (const fn of Object.values(sync)) expect(fn).not.toHaveBeenCalled();
});
