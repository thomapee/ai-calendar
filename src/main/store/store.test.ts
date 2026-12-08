import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CalendarEvent } from "../../shared/types";
import { Store } from "./index";

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "store-"));
  file = path.join(dir, "data.json");
});

function ev(title: string): CalendarEvent {
  return {
    id: crypto.randomUUID(),
    title,
    notes: "",
    date: "2026-11-25",
    start: "14:00",
    end: "16:00",
    repeat: null,
    courseId: null,
    assignmentId: null,
  };
}

test("a missing file opens default data", async () => {
  const { store, recovered } = await Store.open(file);
  expect(recovered).toBeNull();
  expect(store.data.settings).toMatchObject({
    weekStartsOn: 1,
    dayStart: "08:00",
    dayEnd: "23:00",
    slotMinutes: 30,
  });
});

test("a corrupt or invalid file is set aside, never overwritten", async () => {
  await writeFile(file, "{oops");
  const { store, recovered } = await Store.open(
    file,
    () => new Date(2026, 10, 21, 15, 30, 0),
  );
  expect(recovered).toMatch(/data\.broken-20261121-153000\.json$/);
  expect(await readFile(recovered!, "utf8")).toBe("{oops");
  expect(store.data.events).toEqual([]);
});

test("a file from a newer app is refused and left as it is", async () => {
  await writeFile(file, JSON.stringify({ version: 7 }));
  await expect(Store.open(file)).rejects.toThrow("請安裝最新版");
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ version: 7 });
});

test("a version 5 file keeps its data, loses its 類別 and colours, and gets a model and 思考程度 offered now", async () => {
  const { store } = await Store.open(file);
  await store.change("新增行程：打工", (d) => {
    d.events.push(ev("打工"));
  });
  const v6 = JSON.parse(await readFile(file, "utf8")) as {
    events: object[];
  };
  const v5 = {
    ...v6,
    version: 5,
    categories: [{ id: "k1", name: "課程" }],
    events: v6.events.map((e) => ({ ...e, categoryId: "k1" })),
    settings: {
      ...store.data.settings,
      ai: { model: "gemini-2.5-pro", systemPrompt: null, thinking: "off" },
    },
  };
  await writeFile(file, JSON.stringify(v5));
  const { store: again, recovered } = await Store.open(file);
  expect(recovered).toBeNull();
  expect(again.data.version).toBe(6);
  expect(again.data.events).toEqual(store.data.events);
  expect(again.data).not.toHaveProperty("categories");
  expect(again.data.settings.ai).toEqual({
    model: "gemini-4-hydrogen",
    systemPrompt: null,
    thinking: "low",
    agy: {},
  });
});

test("change saves to disk and reopening reads it back", async () => {
  const { store } = await Store.open(file);
  await store.change("新增行程：打工", (d) => {
    d.events.push(ev("打工"));
  });
  const { store: again } = await Store.open(file);
  expect(again.data.events.map((e) => e.title)).toEqual(["打工"]);
  expect((await readdir(dir)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
});

test("undo and redo step through changes and return their labels", async () => {
  const { store } = await Store.open(file);
  await store.change("新增行程：打工", (d) => {
    d.events.push(ev("打工"));
  });
  expect(store.canUndo()).toBe(true);
  expect(await store.undo()).toBe("新增行程：打工");
  expect(store.data.events).toEqual([]);
  expect(store.canRedo()).toBe(true);
  expect(await store.redo()).toBe("新增行程：打工");
  expect(store.data.events).toHaveLength(1);
  const { store: again } = await Store.open(file);
  expect(again.data.events).toHaveLength(1);
});

test("a new change clears redo; history keeps the last 50", async () => {
  const { store } = await Store.open(file);
  for (let i = 0; i < 55; i++) {
    await store.change(`第 ${i} 次`, (d) => {
      d.events.push(ev(String(i)));
    });
  }
  let undone = 0;
  while ((await store.undo()) !== null) undone++;
  expect(undone).toBe(50);
  expect(store.data.events).toHaveLength(5);
  expect(await store.undo()).toBeNull();

  await store.change("再加一個", (d) => {
    d.events.push(ev("x"));
  });
  expect(store.canRedo()).toBe(false);
  expect(await store.redo()).toBeNull();
});

test("a change whose result fails the schema throws and leaves data unchanged", async () => {
  const { store } = await Store.open(file);
  await expect(
    store.change("壞掉", (d) => {
      d.events.push({ ...ev("x"), start: "25:00" });
    }),
  ).rejects.toThrow();
  expect(store.data.events).toEqual([]);
  expect(store.canUndo()).toBe(false);
});

test("listeners hear every change, undo and redo", async () => {
  const { store } = await Store.open(file);
  const seen: number[] = [];
  const off = store.onChange((d) => seen.push(d.events.length));
  await store.change("a", (d) => {
    d.events.push(ev("a"));
  });
  await store.undo();
  await store.redo();
  off();
  await store.change("b", (d) => {
    d.events.push(ev("b"));
  });
  expect(seen).toEqual([1, 0, 1]);
});

test("changes started together all land, in order, on disk and in memory", async () => {
  const { store } = await Store.open(file);
  await Promise.all(
    ["a", "b", "c"].map((t) =>
      store.change(t, (d) => {
        d.events.push(ev(t));
      }),
    ),
  );
  expect(store.data.events.map((e) => e.title)).toEqual(["a", "b", "c"]);
  const { store: again } = await Store.open(file);
  expect(again.data.events.map((e) => e.title)).toEqual(["a", "b", "c"]);
});

test("undos started together each undo one step, and disk matches memory", async () => {
  const { store } = await Store.open(file);
  for (const t of ["a", "b", "c"])
    await store.change(t, (d) => {
      d.events.push(ev(t));
    });
  const labels = await Promise.all([store.undo(), store.undo()]);
  expect(labels).toEqual(["c", "b"]);
  expect(store.data.events.map((e) => e.title)).toEqual(["a"]);
  const { store: again } = await Store.open(file);
  expect(again.data.events.map((e) => e.title)).toEqual(["a"]);
});

test("a corrupt file is moved aside, so the next start opens cleanly", async () => {
  await writeFile(file, "{oops");
  await Store.open(file);
  const { recovered } = await Store.open(file);
  expect(recovered).toBeNull();
});

test("change returns what its callback returns", async () => {
  const { store } = await Store.open(file);
  const e = ev("a");
  const id = await store.change("x", (d) => {
    d.events.push(e);
    return e.id;
  });
  expect(id).toBe(e.id);
});

test("a change queued behind another runs on the data the first one made", async () => {
  const { store } = await Store.open(file);
  const e = ev("a");
  await store.change("add", (d) => {
    d.events.push(e);
  });
  await Promise.all([
    store.change("title", (d) => {
      d.events[0]!.title = "b";
    }),
    store.change("notes", (d) => {
      d.events[0]!.notes = "n";
    }),
  ]);
  expect(store.data.events[0]).toMatchObject({ title: "b", notes: "n" });
});

test("a data.json holding an impossible date still loads and can change", async () => {
  const { store: first } = await Store.open(file);
  await first.change("add", (d) => {
    d.events.push({ ...ev("odd"), date: "2026-02-31" });
  });
  const { store, recovered } = await Store.open(file);
  expect(recovered).toBeNull();
  expect(store.data.events[0]!.date).toBe("2026-02-31");
  await store.change("more", (d) => {
    d.events.push(ev("b"));
  });
  expect(store.data.events).toHaveLength(2);
});

test("after close, a change queued before it is saved and none after", async () => {
  const { store } = await Store.open(file);
  const before = store.change("新增行程：打工", (d) => {
    d.events.push(ev("打工"));
  });
  await store.close();
  await before;
  await expect(
    store.change("新增行程：晚了", (d) => {
      d.events.push(ev("晚了"));
    }),
  ).rejects.toThrow("closed");
  const { store: again } = await Store.open(file);
  expect(again.data.events.map((e) => e.title)).toEqual(["打工"]);
});

test("beforeSave runs before each change and undo, and a refusal or a failed save puts it back", async () => {
  const { store } = await Store.open(file);
  const log: string[] = [];
  let refuse = false;
  store.beforeSave(() => {
    if (refuse) return Promise.reject(new Error("busy"));
    log.push("prepare");
    return Promise.resolve(() => {
      log.push("put back");
      return Promise.resolve();
    });
  });
  await store.change("新增行程：a", (d) => void d.events.push(ev("a")));
  refuse = true;
  await expect(store.undo()).rejects.toThrow("busy");
  expect(store.data.events).toHaveLength(1);
  refuse = false;
  await store.close();
  await expect(
    store.change("新增行程：b", (d) => void d.events.push(ev("b"))),
  ).rejects.toThrow("closed");
  expect(log).toEqual(["prepare", "prepare", "put back"]);
});
