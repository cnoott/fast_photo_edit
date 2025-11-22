import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Database } from "bun:sqlite";
import { createTables } from "./schema";

const DEFAULT_DB_PATH = "data/app.db";

export type DB = Database;

export async function openDatabase(dbPath: string = DEFAULT_DB_PATH): Promise<DB> {
  const resolvedPath = resolve(dbPath);
  await mkdir(dirname(resolvedPath), { recursive: true });
  const db = new Database(resolvedPath, { strict: true, create: true });
  createTables(db);
  return db;
}

export function getAppState(db: DB, key: string): string | null {
  const row = db
    .query("SELECT value FROM app_state WHERE key = $key")
    .get({ key }) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setAppState(db: DB, key: string, value: string) {
  db.query(
    `INSERT INTO app_state (key, value)
     VALUES ($key, $value)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run({ key, value });
}
