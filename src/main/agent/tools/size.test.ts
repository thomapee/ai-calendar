import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openTempStore } from "../../actions/test-helpers";
import { realDisk } from "../../courses";
import {
  appTools,
  documentTools,
  pdfTools,
  summarizeTools,
  tronclassTools,
} from ".";

/** What the model is sent for the app tools on every request: descriptions and JSON schemas. */
const BUDGET = 6500;

test("the app tools' descriptions and parameter schemas stay under the budget", async () => {
  const store = await openTempStore();
  const root = await mkdtemp(path.join(os.tmpdir(), "ws-"));
  const tools = [
    ...appTools({ store, disk: realDisk(root) }),
    ...pdfTools({
      root: () => root,
      materialDirs: () => [],
      printToPdf: () => Promise.resolve(),
    }),
    ...documentTools({ root: () => root, python: null }),
    ...summarizeTools({
      root: () => root,
      python: null,
      complete: () => Promise.resolve(""),
    }),
    ...tronclassTools({
      tronclass: {
        overview: () => Promise.resolve(""),
        course: () => Promise.resolve(""),
        downloadFile: () => Promise.resolve({ path: "", name: "", size: 0 }),
      },
      store,
      defaultRoot: () => root,
    }),
  ];
  const size = (t: (typeof tools)[number]) =>
    t.description.length + JSON.stringify(t.parameters).length;
  const sizes = tools.map((t) => `${t.name}:${size(t)}`).join(" ");
  const total = tools.reduce((n, t) => n + size(t), 0);
  expect(total, sizes).toBeLessThan(BUDGET);
});
