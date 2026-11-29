import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLyrics, lyricIndex } from '../music/lyrics.mjs';
test('LRC supports repeated timestamps, fractions, offsets and chronological order', () => {
  const rows = parseLyrics('[ti:歌曲]\n[offset:500]\n[00:12.50][01:00.005]第一句\n[00:02.0]开头\n[99:99.0]invalid');
  assert.deepEqual(rows, [{
    time: 1.5,
    text: '开头'
  }, {
    time: 12,
    text: '第一句'
  }, {
    time: 59.505,
    text: '第一句'
  }]);
  assert.equal(lyricIndex(rows, 1), -1);
  assert.equal(lyricIndex(rows, 13), 1);
  assert.equal(lyricIndex(rows, 65), 2);
});
test('untimed lyrics remain readable and metadata does not become lyrics', () => {
  assert.deepEqual(parseLyrics('[ar:歌手]\n第一行\n第二行'), [{
    time: null,
    text: '第一行'
  }, {
    time: null,
    text: '第二行'
  }]);
  assert.deepEqual(parseLyrics('[ti:empty]'), []);
  assert.equal(lyricIndex(parseLyrics('纯文本'), 100), -1);
});
