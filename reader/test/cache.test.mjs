import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, closeDb } from '../../reader-engine/src/db.mjs';
test('chapter cache rejects oversized text and expires old content', async () => {
  const db = openDb(':memory:');
  try {
    const insert = db.prepare('INSERT INTO contents VALUES(?,?,?,?)');
    insert.run(1, 0, 'old', Date.now() - 8 * 86400000);
    insert.run(1, 1, 'recent', Date.now());
    insert.run(1, 2, 'x'.repeat(262145), Date.now());
    const rows = await db.prepare('SELECT idx FROM contents').all();
    assert.deepEqual(rows.map(r => r.idx), [1]);
    assert.equal((await db.prepare('PRAGMA max_page_count').get()).max_page_count, 32768);
  } finally {
    closeDb();
  }
});
