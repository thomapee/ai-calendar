import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

const REVISION_KEY = "calendar_revision";

export class MigrationError extends Error {
  constructor(
    message: string,
    readonly dbPath: string,
    readonly backupPath: string | null,
  ) {
    super(message);
    this.name = "MigrationError";
  }
}

/** Journal entries newer than the last applied migration (drizzle compares `created_at`). */
export function pendingMigrations(
  sqlite: Database.Database,
  migrationsDir: string,
): number {
  const journal = JSON.parse(
    readFileSync(path.join(migrationsDir, "meta", "_journal.json"), "utf8"),
  ) as { entries: { when: number }[] };
  const hasTable = sqlite
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='__drizzle_migrations'",
    )
    .get();
  if (!hasTable) return journal.entries.length;
  const last = sqlite
    .prepare("SELECT max(created_at) AS at FROM __drizzle_migrations")
    .get() as { at: number | null };
  const at = last.at ?? -Infinity;
  return journal.entries.filter((e) => e.when > at).length;
}

function timestamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function openDb(
  file: string,
  migrationsDir: string = path.join(process.cwd(), "drizzle"),
): Db {
  const existed =
    file !== ":memory:" && existsSync(file) && statSync(file).size > 0;
  const sqlite = new Database(file);
  let backupPath: string | null = null;
  try {
    if (existed && pendingMigrations(sqlite, migrationsDir) > 0) {
      backupPath = `${file}.bak-${timestamp(new Date())}`;
      sqlite.prepare("VACUUM INTO ?").run(backupPath);
    }
    if (file !== ":memory:") sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: migrationsDir });
    db.insert(schema.settings).values({ id: 1 }).onConflictDoNothing().run();
    db.insert(schema.meta)
      .values({ key: REVISION_KEY, value: "0" })
      .onConflictDoNothing()
      .run();
    return db;
  } catch (err) {
    sqlite.close();
    if (file === ":memory:") throw err;
    throw new MigrationError(
      err instanceof Error ? err.message : String(err),
      path.resolve(file),
      backupPath === null ? null : path.resolve(backupPath),
    );
  }
}

let singleton: Db | undefined;
let failure: MigrationError | undefined;

export function getDb(): Db {
  // A failed migration is remembered so repeated calls do not take a backup each time.
  if (failure) throw failure;
  if (!singleton) {
    const file = process.env.PLANNER_DB_PATH ?? ".data/planner.db";
    mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    try {
      singleton = openDb(file);
    } catch (err) {
      if (err instanceof MigrationError) failure = err;
      throw err;
    }
  }
  return singleton;
}

export function getRevision(db: Db): number {
  const row = db.get<{ value: string }>(
    sql`SELECT value FROM meta WHERE key = ${REVISION_KEY}`,
  );
  return Number(row.value);
}

export function bumpRevision(db: Db): number {
  const row = db.get<{ value: string }>(
    sql`UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = ${REVISION_KEY} RETURNING value`,
  );
  return Number(row.value);
}
