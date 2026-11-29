/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * 家庭版本机 SQLite 适配器（node:sqlite）。
 * 替代 better-sqlite3：实现 DatabaseAdapter 接口，供 D1Storage 直接消费，
 * 让 `NEXT_PUBLIC_STORAGE_TYPE=d1` 落到本机 SQLite 文件而无任何原生 npm 依赖。
 * node:sqlite 是同步 API；对外包装成 D1 风格的 Promise 接口，与 D1Storage 调用约定一致。
 */

import type {
  DatabaseAdapter,
  D1PreparedStatement,
  D1Result,
} from './d1-adapter';

type SQLiteSyncDatabase = {
  prepare(sql: string): SQLiteSyncStatement;
  exec(sql: string): void;
  close(): void;
  transaction<T>(fn: (...args: unknown[]) => T): (...args: unknown[]) => T;
};

type SQLiteSyncStatement = {
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Record<string, unknown>[];
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
};

export class NodeSQLiteAdapter implements DatabaseAdapter {
  private db: SQLiteSyncDatabase;

  constructor(db: SQLiteSyncDatabase) {
    this.db = db;
  }

  prepare(query: string): D1PreparedStatement {
    const stmt = this.db.prepare(query);
    return new NodeSQLitePreparedStatement(stmt);
  }

  batch(statements: D1PreparedStatement[]): Promise<D1Result[]> {
    // node:sqlite 无异步事务；串行执行，单个失败即整体失败。
    return Promise.resolve(
      statements.map((statement) => {
        const result = (statement as NodeSQLitePreparedStatement).runSync();
        if (!result.success) {
          throw new Error(result.error || 'SQLite batch statement failed');
        }
        return result;
      })
    );
  }

  exec(query: string): void {
    this.db.exec(query);
  }
}

class NodeSQLitePreparedStatement implements D1PreparedStatement {
  private stmt: SQLiteSyncStatement;
  private params: unknown[] = [];

  constructor(stmt: SQLiteSyncStatement) {
    this.stmt = stmt;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    this.params = values;
    return this;
  }

  async first<T = unknown>(colName?: string): Promise<T | null> {
    try {
      const result = this.stmt.get(...this.params);
      if (!result) return null;
      if (colName) return (result[colName] as T) ?? null;
      return result as T;
    } catch (err) {
      console.error('SQLite first() error:', err);
      return null;
    }
  }

  async run<T = unknown>(): Promise<D1Result<T>> {
    return this.runSync();
  }

  async all<T = unknown>(): Promise<D1Result<T>> {
    try {
      const results = this.stmt.all(...this.params);
      return { success: true, results: results as T[] };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('SQLite all() error:', message);
      return { success: false, error: message, results: [] };
    }
  }

  // 同步版本（batch 与 run 复用）
  runSync(): D1Result {
    try {
      const info = this.stmt.run(...this.params);
      return {
        success: true,
        meta: {
          changes: info.changes,
          last_row_id: Number(info.lastInsertRowid),
        },
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { success: false, error: message };
    }
  }
}
