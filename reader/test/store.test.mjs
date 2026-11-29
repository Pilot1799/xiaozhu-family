import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../store.mjs';
test('signed search results cannot be forged into arbitrary upstream requests', async () => {
  const s = await createLibrary(':memory:', 'test-secret');
  try {
    const item = {
      sourceId: 1,
      bookUrl: 'https://books.example/book/1',
      name: '书名',
      author: '作者'
    };
    assert.deepEqual(s.accept(s.ticket(item)), item);
    assert.throws(() => s.accept(s.ticket(item).replace(/.$/, 'z')));
    assert.throws(() => s.accept(Buffer.from(JSON.stringify({
      ...item,
      bookUrl: 'http://127.0.0.1'
    })).toString('base64url')));
  } finally {
    s.db.close();
  }
});
test('bookshelf is isolated by account, idempotent, bounded and safe to remove', async () => {
  const s = await createLibrary(':memory:', 'test-secret');
  try {
    for (let i = 0; i < 101; i++) {
      const b = await s.save({
        sourceId: 1,
        bookUrl: 'https://example.com/' + i,
        name: '书' + i
      }, {
        name: '书' + i
      });
      if (i < 100) {
        await s.add('alice', b.id);
        await s.add('alice', b.id);
      } else await assert.rejects(async () => await s.add('alice', b.id), /100/);
    }
    assert.equal((await s.list('alice')).length, 100);
    assert.equal((await s.list('bob')).length, 0);
    const first = (await s.list('alice'))[0];
    await s.remove('bob', first.id);
    assert.equal((await s.list('alice')).length, 100);
    await s.add('bob', first.id);
    await s.remove('alice', first.id);
    assert.equal((await s.list('alice')).length, 99);
    assert.equal((await s.list('bob')).length, 1);
    assert.equal((await s.list('bob'))[0].descriptor, undefined);
  } finally {
    s.db.close();
  }
});
test('refreshing a serial catalog records its newest chapter and preserves shelf membership', async () => {
  const s = await createLibrary(':memory:', 'secret');
  try {
    const b = await s.save({
      sourceId: 20,
      bookUrl: 'https://example.com/live',
      name: '连载书'
    }, {
      name: '连载书',
      kind: '连载中'
    });
    await s.add('alice', b.id);
    assert.equal(await s.tocAt(b.id), 0);
    await s.noteToc(b.id, [{
      title: '第一章'
    }, {
      title: '最新第二章'
    }], '连载中');
    const result = (await s.list('alice'))[0];
    assert.equal(result.chapterCount, 2);
    assert.equal(result.lastChapter, '最新第二章');
    assert.equal(result.status, '连载中');
    assert.ok((await s.tocAt(b.id)) > 0);
    await s.cacheSave('ranks', {
      groups: [{
        title: '推荐',
        items: []
      }]
    });
    assert.equal((await s.cache('ranks')).data.groups.length, 1);
    await s.cacheSave('ranks', {
      groups: []
    });
    assert.equal((await s.db.prepare('select count(*) n from catalog_cache').get()).n, 1);
  } finally {
    s.db.close();
  }
});

test('recent progress keeps ten books per reader and ignores older device updates', async () => {
  const library = await createLibrary(':memory:', 'secret');
  try {
    const at = Date.now() - 2000;
    for (let index = 0; index < 11; index++) {
      const descriptor = {sourceId: 1, bookUrl: 'https://books.example/' + index, name: 'Book ' + index};
      const { id } = await library.save(descriptor, {name: descriptor.name});
      const position = {id, chapterIndex: index, fraction: 0.3, at: at + index};
      await library.saveProgress('alice', position);
      await library.saveProgress('alice', {...position, chapterIndex: 99, at: at - 1});
      if (index === 0) await library.saveProgress('bob', position);
    }
    assert.deepEqual((await library.recent('alice')).map(b => b.chapterIndex), [10,9,8,7,6,5,4,3,2,1]);
    assert.equal((await library.recent('bob'))[0].chapterIndex, 0);
  } finally { await library.db.close(); }
});
