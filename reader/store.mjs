import { openDatabase } from '../shared/database.mjs';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
export class Failure extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export async function createLibrary(file, key) {
  const db = await openDatabase(file, {
    schema: 'reader'
  });
  await db.exec(`PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;PRAGMA busy_timeout=5000;PRAGMA max_page_count=16384;PRAGMA journal_size_limit=4194304;
 CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY,descriptor TEXT NOT NULL,metadata TEXT NOT NULL,accessed INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS shelf(owner TEXT NOT NULL,book TEXT NOT NULL REFERENCES books(id),added INTEGER NOT NULL,PRIMARY KEY(owner,book));
 CREATE INDEX IF NOT EXISTS shelf_book ON shelf(book);
 CREATE TABLE IF NOT EXISTS reading_progress(owner TEXT NOT NULL,book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,position TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(owner,book));
 CREATE INDEX IF NOT EXISTS progress_recent ON reading_progress(owner,updated DESC,book);
 CREATE TABLE IF NOT EXISTS catalog_cache(name TEXT PRIMARY KEY,payload TEXT NOT NULL,updated INTEGER NOT NULL);`);
  if (!(await db.prepare('PRAGMA table_info(books)').all()).some(c => c.name === 'toc_at')) await db.exec('ALTER TABLE books ADD COLUMN toc_at INTEGER NOT NULL DEFAULT 0');
  const sign = s => createHmac('sha256', key).update('book:' + s).digest('hex');
  const publicBook = r => ({
    id: r.id,
    ...JSON.parse(r.metadata)
  });
  return {
    db,
    ticket(item) {
      const descriptor = {
        sourceId: item.sourceId,
        bookUrl: item.bookUrl,
        name: item.name,
        author: item.author
      };
      const s = Buffer.from(JSON.stringify(descriptor)).toString('base64url');
      return s + '.' + sign(s);
    },
    accept(token) {
      if (typeof token !== 'string' || token.length > 12000) throw new Failure('图书链接无效');
      const [s, h] = token.split('.');
      const actual = sign(s || '');
      if (!h || h.length !== actual.length || !timingSafeEqual(Buffer.from(h), Buffer.from(actual))) throw new Failure('图书链接无效');
      let d;
      try {
        d = JSON.parse(Buffer.from(s, 'base64url'));
      } catch {
        throw new Failure('图书链接无效');
      }
      if (!Number.isInteger(d.sourceId) || !/^https?:\/\//.test(d.bookUrl)) throw new Failure('图书链接无效');
      return d;
    },
    async save(descriptor, book) {
      const id = createHash('sha256').update(descriptor.sourceId + '|' + descriptor.bookUrl).digest('hex').slice(0, 32);
      const metadata = {
        name: book.name || descriptor.name,
        author: book.author || descriptor.author,
        cover: book.cover || '',
        intro: (book.intro || '').slice(0, 3000),
        chapterCount: book.chapterCount || 0,
        lastChapter: book.lastChapter || '',
        status: /连载/.test(book.kind || '') ? '连载中' : /完结/.test(book.kind || '') ? '已完结' : ''
      };
      if (!(await db.prepare('SELECT 1 FROM books WHERE id=?').get(id)) && (await db.prepare('SELECT count(*) n FROM books').get()).n >= 10000) throw new Failure('书库正在整理，请稍后重试', 503);
      await db.prepare('INSERT INTO books(id,descriptor,metadata,accessed) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET metadata=excluded.metadata,accessed=excluded.accessed').run(id, JSON.stringify(descriptor), JSON.stringify(metadata), Date.now());
      return {
        id,
        ...metadata
      };
    },
    async get(id) {
      const r = await db.prepare('SELECT * FROM books WHERE id=?').get(id);
      if (!r) throw new Failure('图书记录不存在，请重新搜索', 404);
      await db.prepare('UPDATE books SET accessed=? WHERE id=?').run(Date.now(), id);
      return {
        ...publicBook(r),
        descriptor: JSON.parse(r.descriptor)
      };
    },
    async list(owner) {
      return (await db.prepare('SELECT b.* FROM books b JOIN shelf s ON s.book=b.id WHERE s.owner=? ORDER BY s.added DESC').all(owner)).map(publicBook);
    },
    async add(owner, id) {
      await this.get(id);
      return await db.transaction(async () => {
        if (!(await db.prepare('SELECT 1 FROM shelf WHERE owner=? AND book=?').get(owner, id)) && (await db.prepare('SELECT count(*) n FROM shelf WHERE owner=?').get(owner)).n >= 100) throw new Failure('书架最多保留 100 本，请先移除不再阅读的书');
        await db.prepare('INSERT OR IGNORE INTO shelf VALUES(?,?,?)').run(owner, id, Date.now());
        return {
          ok: true
        };
      });
    },
    async remove(owner, id) {
      await db.prepare('DELETE FROM shelf WHERE owner=? AND book=?').run(owner, id);
      return {
        ok: true
      };
    },
    async recent(owner) {
      const rows = await db.prepare('SELECT b.*,p.position,p.updated FROM reading_progress p JOIN books b ON b.id=p.book WHERE p.owner=? ORDER BY p.updated DESC,p.book LIMIT 10').all(owner);
      return rows.map(row => ({ ...publicBook(row), ...JSON.parse(row.position), at: row.updated }));
    },
    async saveProgress(owner, item) {
      if (!item || !/^[a-f0-9]{32}$/.test(item.id) || !Number.isSafeInteger(item.chapterIndex) ||
          item.chapterIndex < 0 || item.chapterIndex > 30000 || !Number.isFinite(item.fraction) ||
          item.fraction < 0 || item.fraction > 1 || !Number.isSafeInteger(item.at) || item.at <= 0) {
        throw new Failure('阅读位置无效');
      }
      const updated = Math.min(Date.now(), item.at);
      const position = JSON.stringify({
        chapterIndex: item.chapterIndex, fraction: item.fraction,
        chapterTitle: String(item.chapterTitle || '').slice(0, 180),
        percent: Math.max(0, Math.min(100, Math.round(Number(item.percent) || 0)))
      });
      await db.transaction(async () => {
        await this.get(item.id);
        await db.prepare(`INSERT INTO reading_progress VALUES(?,?,?,?)
          ON CONFLICT(owner,book) DO UPDATE SET position=excluded.position,updated=excluded.updated
          WHERE excluded.updated > reading_progress.updated`).run(owner, item.id, position, updated);
        await db.prepare(`DELETE FROM reading_progress WHERE owner=? AND book NOT IN
          (SELECT book FROM reading_progress WHERE owner=? ORDER BY updated DESC,book LIMIT 10)`).run(owner, owner);
      });
      return { ok: true };
    },
    async tocAt(id) {
      return (await db.prepare('SELECT toc_at FROM books WHERE id=?').get(id))?.toc_at || 0;
    },
    async noteToc(id, items, status = '') {
      const r = await db.prepare('SELECT metadata FROM books WHERE id=?').get(id);
      if (!r) return;
      const metadata = {
        ...JSON.parse(r.metadata),
        chapterCount: items.length,
        lastChapter: items.at(-1)?.title || '',
        ...(status ? {
          status
        } : {})
      };
      await db.prepare('UPDATE books SET metadata=?,toc_at=? WHERE id=?').run(JSON.stringify(metadata), Date.now(), id);
    },
    async cache(name) {
      const r = await db.prepare('SELECT * FROM catalog_cache WHERE name=?').get(name);
      return r ? {
        data: JSON.parse(r.payload),
        updated: r.updated
      } : null;
    },
    async cacheSave(name, data) {
      const text = JSON.stringify(data);
      if (text.length > 500000) throw new Failure('榜单过大');
      await db.prepare('INSERT INTO catalog_cache VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET payload=excluded.payload,updated=excluded.updated').run(name, text, Date.now());
    },
    async clean() {
      await db.prepare('DELETE FROM books WHERE accessed<? AND id NOT IN(SELECT book FROM shelf) AND id NOT IN(SELECT book FROM reading_progress)').run(Date.now() - 30 * 86400000);
      await db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    }
  };
}
