import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { mkdirSync } from "node:fs";
import path from "node:path";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

const REVISION_KEY = "calendar_revision";

export function openDb(file: string): Db {
  const sqlite = new Database(file);
  if (file !== ":memory:") sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db.insert(schema.settings).values({ id: 1 }).onConflictDoNothing().run();
  db.insert(schema.meta)
    .values({ key: REVISION_KEY, value: "0" })
    .onConflictDoNothing()
    .run();
  return db;
}

let singleton: Db | undefined;

export function getDb(): Db {
  if (!singleton) {
    const file = process.env.PLANNER_DB_PATH ?? ".data/planner.db";
    mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    singleton = openDb(file);
  }
  return singleton;
}

export function bumpRevision(db: Db): number {
  const row = db.get<{ value: string }>(
    sql`UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = ${REVISION_KEY} RETURNING value`,
  );
  return Number(row.value);
}
