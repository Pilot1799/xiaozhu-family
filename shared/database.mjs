import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';

// 家庭版：SQLite-only。PostgreSQL 分支已整体移除，不引入 pg 依赖。
// openDatabase(path) 返回一个串行化包装的 node:sqlite DatabaseSync，
// 接口保持与各调用方（accounts/music/reader）一致：prepare/exec/close/transaction。

export async function openDatabase(path) {
  const db = new DatabaseSync(path);
  const context = new AsyncLocalStorage();
  let tail = Promise.resolve();
  const serial = fn => {
    if (context.getStore()) return Promise.resolve().then(fn);
    const result = tail.then(fn);
    tail = result.catch(() => {});
    return result;
  };
  return {
    prepare(sql) { const statement = db.prepare(sql); return {
      get: (...args) => serial(() => statement.get(...args)),
      all: (...args) => serial(() => statement.all(...args)),
      run: (...args) => serial(() => statement.run(...args)),
    }; },
    exec: sql => serial(() => db.exec(sql)), close: () => serial(() => db.close()),
    transaction(fn) {
      if (context.getStore()) return fn();
      return serial(async () => {
        db.exec('BEGIN IMMEDIATE');
        try { const value = await context.run(true, fn); db.exec('COMMIT'); return value; }
        catch (error) { db.exec('ROLLBACK'); throw error; }
      });
    },
  };
}
