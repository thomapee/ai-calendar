import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openTempStore } from "../../actions/test-helpers";
import { realDisk } from "../../courses";
import { appTools, documentTools, pdfTools, tronclassTools } from ".";

/** What the model is sent for the app tools on every request: descriptions and JSON schemas. */
const BUDGET = 5500;
/** Added only when a TronClass account is saved. */
const TRONCLASS_BUDGET = 1100;

const size = (t: { description: string; parameters: unknown }) =>
  t.description.length + JSON.stringify(t.parameters).length;

test("the app tools' descriptions and parameter schemas stay under the budget", async () => {
  const store = await openTempStore();
  const root = await mkdtemp(path.join(os.tmpdir(), "ws-"));
  const tools = [
    ...appTools({ store, disk: realDisk(root) }),
    ...pdfTools({
      root: () => root,
      reach: {
        read: [root],
        write: [root],
        privateArea: { dir: path.join(root, "app"), except: [] },
      },
      materialDirs: () => [],
      printToPdf: () => Promise.resolve(),
    }),
    ...documentTools({
      root: () => root,
      reach: {
        read: [root],
        write: [root],
        privateArea: { dir: path.join(root, "app"), except: [] },
      },
      python: null,
    }),
  ];
  const sizes = tools.map((t) => `${t.name}:${size(t)}`).join(" ");
  const total = tools.reduce((n, t) => n + size(t), 0);
  expect(total, sizes).toBeLessThan(BUDGET);
});

test("the TronClass tools stay under their own budget", async () => {
  const store = await openTempStore();
  const tools = tronclassTools({
    tronclass: {
      overview: () => Promise.resolve(""),
      course: () => Promise.resolve(""),
      downloadFile: () => Promise.resolve({ path: "", name: "", size: 0 }),
      submitHomework: () => Promise.reject(new Error("unused")),
      check: () => Promise.reject(new Error("unused")),
    },
    store,
    defaultRoot: () => "",
    confirmSubmit: () => Promise.resolve(true),
  });
  const sizes = tools.map((t) => `${t.name}:${size(t)}`).join(" ");
  const total = tools.reduce((n, t) => n + size(t), 0);
  expect(total, sizes).toBeLessThan(TRONCLASS_BUDGET);
});
