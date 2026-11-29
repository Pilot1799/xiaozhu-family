import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlaybackQueue } from '../music/queue.mjs';
import { createMusicMediaSession } from '../music/media-session.mjs';
const songs = ['甲', '乙', '丙', '丁'].map((name, i) => ({
  name,
  singer: '歌手',
  source: 'wy',
  songmid: String(i)
}));
test('shuffle visits every other song once and previous follows actual listening history', () => {
  const q = createPlaybackQueue({
    random: () => 0
  });
  q.replace(songs);
  q.setMode('shuffle');
  const visited = [q.snapshot().index];
  for (let i = 0; i < 3; i++) {
    q.step(1);
    visited.push(q.snapshot().index);
  }
  assert.equal(new Set(visited).size, 4);
  assert.notDeepEqual(visited, [0, 1, 2, 3]);
  q.step(-1);
  assert.equal(q.snapshot().index, visited[2]);
  q.step(1);
  assert.equal(q.snapshot().index, visited[3]);
  q.step(1);
  assert.notEqual(q.snapshot().index, visited[3]);
  assert.deepEqual(q.snapshot().list, songs);
});
test('switching mode keeps the current song and sequential next follows original order', () => {
  const q = createPlaybackQueue({
    random: () => 0
  });
  q.replace(songs, songs[2]);
  q.setMode('shuffle');
  assert.equal(q.snapshot().index, 2);
  q.step(1);
  const current = q.snapshot().index;
  q.setMode('sequence');
  assert.equal(q.snapshot().index, current);
  q.step(1);
  assert.equal(q.snapshot().index, (current + 1) % 4);
  q.select(3);
  q.step(1);
  assert.equal(q.snapshot().index, 0);
});
test('empty and one-song queues remain safe in shuffle and selection resets history', () => {
  const q = createPlaybackQueue();
  q.setMode('shuffle');
  assert.equal(q.step(1), null);
  q.replace([songs[0]]);
  assert.equal(q.step(1), songs[0]);
  assert.equal(q.step(-1), songs[0]);
  q.replace(songs);
  q.select(2);
  assert.equal(q.step(-1), songs[2]);
  q.clear();
  assert.equal(q.step(-1), null);
  assert.equal(q.snapshot().mode, 'shuffle');
});
function fixture() {
  const audio = new EventTarget();
  Object.assign(audio, {
    duration: 180,
    currentTime: 25,
    paused: false,
    playbackRate: 1,
    play: async () => {},
    pause() {
      this.paused = true;
    }
  });
  const handlers = new Map();
  const media = {
    setActionHandler: (name, fn) => handlers.set(name, fn),
    setPositionState(value) {
      this.position = value;
    }
  };
  return {
    audio,
    media,
    handlers
  };
}
test('lock screen exposes track navigation, disables ten-second skips and follows shuffle history', () => {
  const {
      audio,
      media,
      handlers
    } = fixture(),
    q = createPlaybackQueue({
      random: () => 0
    });
  q.replace(songs);
  q.setMode('shuffle');
  const control = createMusicMediaSession({
    audio,
    mediaSession: media,
    Metadata: class {
      constructor(v) {
        Object.assign(this, v);
      }
    },
    image: () => 'https://img.example/cover.jpg',
    onNext: () => q.step(1),
    onPrevious: () => q.step(-1)
  });
  control.update(songs[0]);
  assert.equal(handlers.get('seekforward'), null);
  assert.equal(handlers.get('seekbackward'), null);
  handlers.get('nexttrack')();
  assert.notEqual(q.snapshot().index, 0);
  handlers.get('previoustrack')();
  assert.equal(q.snapshot().index, 0);
  assert.equal(media.metadata.title, '甲');
  assert.equal(media.playbackState, 'playing');
  handlers.get('seekto')({
    seekTime: 999
  });
  assert.equal(audio.currentTime, 180);
  control.clear();
  assert.equal(media.metadata, null);
  assert.equal(handlers.get('nexttrack'), null);
  assert.equal(media.playbackState, 'none');
});
test('unsupported system controls do not interrupt normal audio playback', () => {
  const {
    audio
  } = fixture();
  const control = createMusicMediaSession({
    audio,
    onNext() {},
    onPrevious() {},
    mediaSession: {
      setActionHandler() {
        throw Error('unsupported');
      },
      setPositionState() {
        throw Error('unsupported');
      }
    },
    Metadata: undefined
  });
  assert.doesNotThrow(() => {
    control.update(songs[0]);
    audio.dispatchEvent(new Event('play'));
    control.clear();
  });
});
