import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSongs, mergePlaylists, plainSong, QUALITIES } from '../music/music-core.mjs';
import { directTarget } from '../subsonic.mjs';
test('cross-platform duplicates merge while live versions and different singers stay distinct', () => {
  const base = {
    name: '江南',
    singer: '林俊杰',
    source: 'wy',
    songmid: '1'
  };
  const rows = mergeSongs([base, {
    ...base,
    source: 'tx',
    songmid: '2'
  }, {
    ...base,
    name: '江南 (Live)',
    songmid: '3'
  }, {
    ...base,
    singer: '其他歌手',
    songmid: '4'
  }, base]);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].candidates.length, 2);
  assert.equal(rows[0].source, 'wy');
  assert.deepEqual(QUALITIES, ['320k', '192k', '128k']);
});
test('saved tracks retain source metadata and canonical IDs for native clients', () => {
  const song = plainSong({
    source: 'tx',
    id: 123,
    songmid: '00abc',
    name: '歌',
    singer: '人',
    strMediaMid: 'media',
    img: 'https://img.example/1.jpg',
    types: [{
      type: '320k'
    }]
  });
  assert.equal(song.id, 'tx_00abc');
  assert.equal(song.meta.songId, '00abc');
  assert.equal(song.meta.strMediaMid, 'media');
  assert.equal(plainSong(song).id, song.id);
  assert.equal(song.candidates, undefined);
});
test('playlist duplicates need matching curator; unknown curators remain separate', () => {
  assert.equal(mergePlaylists([{
    name: '睡前',
    author: '甲',
    source: 'wy',
    id: 1
  }, {
    name: '睡前',
    author: '甲',
    source: 'tx',
    id: 2
  }, {
    name: '睡前',
    author: '乙',
    source: 'kw',
    id: 3
  }, {
    name: '睡前',
    source: 'kw',
    id: 4
  }, {
    name: '睡前',
    source: 'kg',
    id: 5
  }]).length, 4);
});
test('native streaming rejects owned relays, private hosts, credentials and insecure URLs', () => {
  for (const url of ['http://cdn.example/a.mp3', 'https://localhost/a', 'https://127.0.0.1/a', 'https://172.16.0.2/a', 'https://[::1]/a', 'https://u:p@cdn.example/a']) assert.equal(directTarget(url), null);
  assert.equal(directTarget('https://cdn.example/a.mp3'), 'https://cdn.example/a.mp3');
});
