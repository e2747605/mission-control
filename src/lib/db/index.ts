import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { NextResponse } from 'next/server';
import { schema } from './schema';
import { runMigrations } from './migrations';

const DB_PATH = process.env.DATABASE_PATH || path.join(process.cwd(), 'mission-control.db');

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    const isNewDb = !fs.existsSync(DB_PATH);
    
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');

    if (isNewDb) {
      // Brand new databases can be created directly from the latest schema.
      db.exec(schema);
      runMigrations(db);
    } else {
      // Existing databases must migrate first, otherwise the latest schema may
      // reference indexes/columns that are not present yet.
      runMigrations(db);
      db.exec(schema);
    }
    
    if (isNewDb) {
      console.log('[DB] New database created at:', DB_PATH);
    }
  }
  return db;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

// Type-safe query helpers
export function queryAll<T>(sql: string, params: unknown[] = []): T[] {
  const stmt = getDb().prepare(sql);
  return stmt.all(...params) as T[];
}

export function queryOne<T>(sql: string, params: unknown[] = []): T | undefined {
  const stmt = getDb().prepare(sql);
  return stmt.get(...params) as T | undefined;
}

export function run(sql: string, params: unknown[] = []): Database.RunResult {
  const stmt = getDb().prepare(sql);
  return stmt.run(...params);
}

export function transaction<T>(fn: () => T): T {
  const db = getDb();
  return db.transaction(fn)();
}

/**
 * Standard API error response format.
 * Use this in all API routes for consistent error responses.
 */
export function apiError(
  message: string,
  status: number,
  code?: string,
  details?: unknown
) {
  return NextResponse.json(
    {
      error: message,
      code: code || `ERR_${status}`,
      ...(details !== undefined && { details }),
      timestamp: new Date().toISOString(),
    },
    { status }
  );
}

// Export migration utilities for CLI use
export { runMigrations, getMigrationStatus } from './migrations';
