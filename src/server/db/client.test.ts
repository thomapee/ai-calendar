// @vitest-environment node
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  bumpRevision,
  MigrationError,
  openDb,
  pendingMigrations,
} from "./client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import {
  calendarSources,
  classSessions,
  importedEvents,
  items,
  settings,
  steps,
  type StudyWindows,
} from "./schema";

describe("database", () => {
  it("creates the schema with default settings and revision 0", () => {
    const db = openDb(":memory:");
    const s = db.select().from(settings).get();
    expect(s?.id).toBe(1);
    expect((JSON.parse(s!.studyWindows) as StudyWindows)["1"]).toEqual({
      start: "08:00",
      end: "23:00",
    });
    expect(bumpRevision(db)).toBe(1);
    expect(bumpRevision(db)).toBe(2);
  });

  it("enforces foreign keys", () => {
    const db = openDb(":memory:");
    expect(() =>
      db
        .insert(classSessions)
        .values({
          id: "x",
          courseId: "missing",
          weekday: 1,
          startTime: "08:10",
          endTime: "10:00",
        })
        .run(),
    ).toThrow();
  });

  describe("calendar sources", () => {
    const seedSource = (db: ReturnType<typeof openDb>) =>
      db
        .insert(calendarSources)
        .values({
          id: "s1",
          label: "School",
          kind: "ics_url",
          role: "busy",
          createdAt: "2026-11-05T00:00:00Z",
        })
        .run();
    const event = (id: string) => ({
      id,
      sourceId: "s1",
      eventKey: "uid-1",
      title: "Lecture",
      start: "2026-11-06T01:00:00Z",
      end: "2026-11-06T02:00:00Z",
    });

    it("rejects a duplicate (sourceId, eventKey) imported event", () => {
      const db = openDb(":memory:");
      seedSource(db);
      db.insert(importedEvents).values(event("e1")).run();
      expect(() =>
        db.insert(importedEvents).values(event("e2")).run(),
      ).toThrow();
      expect(db.select().from(importedEvents).get()?.allDay).toBe(false);
    });

    it("cascades imported events and nulls items.sourceId on source delete", () => {
      const db = openDb(":memory:");
      seedSource(db);
      db.insert(importedEvents).values(event("e1")).run();
      db.insert(items)
        .values({
          id: "i1",
          kind: "assignment",
          title: "HW",
          sourceId: "s1",
          eventKey: "uid-2",
          createdAt: "2026-11-05T00:00:00Z",
        })
        .run();
      db.delete(calendarSources).where(eq(calendarSources.id, "s1")).run();
      expect(db.select().from(importedEvents).all()).toEqual([]);
      expect(db.select().from(items).get()?.sourceId).toBeNull();
    });

    it("gives a new item empty provenance defaults", () => {
      const db = openDb(":memory:");
      db.insert(items)
        .values({
          id: "i1",
          kind: "other",
          title: "x",
          createdAt: "2026-11-05T00:00:00Z",
        })
        .run();
      const row = db.select().from(items).get();
      expect(row?.editedFields).toBe("[]");
      expect(row?.sourceRemoved).toBe(false);
    });
  });
});

describe("migration backup", () => {
  const tmp = () => mkdtempSync(path.join(tmpdir(), "planner-db-"));
  const migrations = (dir: string, sqls: string[]) => {
    mkdirSync(path.join(dir, "meta"), { recursive: true });
    const entries = sqls.map((sql, idx) => {
      const tag = `000${idx}_m`;
      writeFileSync(path.join(dir, `${tag}.sql`), sql);
      return { idx, version: "6", when: 1000 + idx, tag, breakpoints: true };
    });
    writeFileSync(
      path.join(dir, "meta", "_journal.json"),
      JSON.stringify({ version: "7", dialect: "sqlite", entries }),
    );
  };
  const m0 = "CREATE TABLE settings (id integer PRIMARY KEY);";
  const m1 = "CREATE TABLE meta (key text PRIMARY KEY, value text);";
  const close = (db: ReturnType<typeof openDb>) =>
    (db as unknown as { $client: Database.Database }).$client.close();
  const backups = (dir: string) =>
    readdirSync(dir).filter((f) => f.includes(".bak-"));

  // Wraps the app schema so settings/meta inserts in openDb keep working.
  const realMigrations = path.join(process.cwd(), "drizzle");

  it("writes no backup for a fresh file or an up-to-date file", () => {
    const dir = tmp();
    const file = path.join(dir, "planner.db");
    close(openDb(file, realMigrations));
    expect(backups(dir)).toEqual([]);
    close(openDb(file, realMigrations));
    expect(backups(dir)).toEqual([]);
  });

  it("backs up an existing file with a pending migration, old schema intact", () => {
    const dir = tmp();
    const file = path.join(dir, "planner.db");
    const mdir = path.join(dir, "m");
    migrations(mdir, [m0]);
    const old = new Database(file);
    old.exec(m0);
    old.exec(
      "CREATE TABLE __drizzle_migrations (id integer PRIMARY KEY, hash text, created_at numeric)",
    );
    old.exec(
      "INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('x', 1000)",
    );
    expect(pendingMigrations(old, mdir)).toBe(0);
    old.close();
    migrations(mdir, [m0, m1]);
    const check = new Database(file);
    expect(pendingMigrations(check, mdir)).toBe(1);
    check.close();

    expect(() => openDb(file, mdir)).toThrow(MigrationError); // no app tables to seed
    const [bak] = backups(dir);
    expect(bak).toMatch(/^planner\.db\.bak-\d{14}$/);
    const copy = new Database(path.join(dir, bak!), { readonly: true });
    const tables = copy
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(tables).toContain("settings");
    expect(tables).not.toContain("meta");
    copy.close();
  });

  it("rolls back a failing migration, reports a MigrationError and leaves the file openable", () => {
    const dir = tmp();
    const file = path.join(dir, "planner.db");
    const mdir = path.join(dir, "m");
    const old = new Database(file);
    old.exec(m0);
    old.exec(
      "CREATE TABLE __drizzle_migrations (id integer PRIMARY KEY, hash text, created_at numeric)",
    );
    old.exec(
      "INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('x', 1000)",
    );
    old.close();
    // Only the second migration is pending: its first statement succeeds, its second fails.
    migrations(mdir, [
      m0,
      "CREATE TABLE partial (id integer);\n--> statement-breakpoint\nTHIS IS NOT SQL;",
    ]);

    let error: unknown;
    try {
      openDb(file, mdir);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(MigrationError);
    const e = error as MigrationError;
    expect(e.message).toContain("THIS IS NOT SQL");
    expect(e.dbPath).toBe(path.resolve(file));
    expect(e.backupPath).toBe(path.resolve(path.join(dir, backups(dir)[0]!)));

    const tables = (db: Database.Database) =>
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((r) => (r as { name: string }).name);
    const again = new Database(file);
    expect(tables(again)).not.toContain("partial");
    expect(again.prepare("SELECT count(*) AS n FROM settings").get()).toEqual({
      n: 0,
    });
    expect(
      again.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get(),
    ).toEqual({ n: 1 });
    again.close();
    const copy = new Database(e.backupPath!, { readonly: true });
    expect(tables(copy)).not.toContain("partial");
    copy.close();
  });
});

describe("migration 0004 (agent tab)", () => {
  const realMigrations = path.join(process.cwd(), "drizzle");
  const columns = (sqlite: Database.Database, table: string) =>
    sqlite
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((r) => (r as { name: string }).name);

  it("adds settings.agent_notice_ack_at and steps.updated_at, keeping existing rows", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "planner-db-"));
    // The migrations as they were before 0004.
    const before = path.join(dir, "m");
    cpSync(realMigrations, before, { recursive: true });
    const journalPath = path.join(before, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: { tag: string }[];
    };
    const at0004 = journal.entries.findIndex((e) => e.tag.startsWith("0004_"));
    expect(at0004).toBe(4);
    journal.entries = journal.entries.slice(0, at0004);
    writeFileSync(journalPath, JSON.stringify(journal));

    // Built with drizzle's migrator directly: openDb's seed insert uses today's schema.
    const file = path.join(dir, "planner.db");
    const oldClient = new Database(file);
    migrate(drizzle(oldClient), { migrationsFolder: before });
    oldClient.exec(
      "INSERT INTO settings (id) VALUES (1);" +
        "INSERT INTO items (id, kind, title, created_at) VALUES ('i1', 'other', 'x', '2026-11-05T00:00:00Z');" +
        "INSERT INTO steps (id, item_id, title, minutes, position, status) VALUES ('s1', 'i1', 'A', 30, 0, 'done');",
    );
    expect(columns(oldClient, "steps")).not.toContain("updated_at");
    oldClient.close();

    const db = openDb(file, realMigrations);
    const client = (db as unknown as { $client: Database.Database }).$client;
    expect(columns(client, "settings")).toContain("agent_notice_ack_at");
    expect(columns(client, "steps")).toContain("updated_at");
    expect(db.select().from(settings).get()?.agentNoticeAckAt).toBeNull();
    expect(db.select().from(steps).get()).toMatchObject({
      id: "s1",
      status: "done",
      updatedAt: null,
    });
    client.close();
  });
});
