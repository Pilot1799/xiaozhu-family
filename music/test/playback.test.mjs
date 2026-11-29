import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handlePlayback } from '../playback.mjs';
const song = {
  source: 'kg',
  songmid: 'hash123',
  name: '歌',
  singer: '歌手'
};
const req = (origin = 'https://home.example.test') => Object.assign(Readable.from([Buffer.from(JSON.stringify({
  songInfo: song,
  quality: 'flac'
}))]), {
  method: 'POST',
  headers: {
    host: 'home.example.test',
    origin
  }
});
const res = () => ({
  writeHead(status, headers) {
    this.status = status;
    this.headers = headers;
  },
  end(data) {
    this.data = JSON.parse(data);
  }
});
const authorize = async () => ({
  'x-user-name': 'test',
  'x-user-token': 'test-token'
});
test('web uses the native cross-platform resolver and returns only a direct URL', async () => {
  const output = res();
  let upstream;
  await handlePlayback(req(), output, new URL('https://home.example.test/api/music/url'), {
    authorize,
    fetcher: async (url, options) => {
      upstream = new URL(url);
      assert.equal(options.headers['x-user-token'], 'test-token');
      assert.equal(options.redirect, 'manual');
      return new Response(null, {
        status: 302,
        headers: {
          location: 'https://cdn.example/a.mp3'
        }
      });
    }
  });
  assert.equal(output.status, 200);
  assert.equal(output.data.url, 'https://cdn.example/a.mp3');
  assert.equal(upstream.searchParams.get('id'), 'kg_hash123');
  assert.equal(upstream.searchParams.get('name'), '歌');
  assert.equal(upstream.searchParams.get('maxBitRate'), '320');
  assert.equal(upstream.searchParams.get('format'), 'mp3');
});
test('cross-origin calls and inactive accounts cannot resolve songs', async () => {
  let calls = 0;
  const fetcher = async () => {
    calls++;
  };
  const output = res();
  await handlePlayback(req('https://wrong.example'), output, new URL('https://home.example.test/api/music/url'), {
    authorize,
    fetcher
  });
  assert.equal(output.status, 403);
  const denied = res();
  await handlePlayback(req(), denied, new URL('https://home.example.test/api/music/url'), {
    authorize: async () => {
      throw Object.assign(Error('denied'), {
        status: 403
      });
    },
    fetcher
  });
  assert.equal(denied.status, 403);
  assert.equal(calls, 0);
});
test('audio responses and owned redirects are rejected without relaying bytes', async () => {
  for (const response of [new Response(new ReadableStream({
    cancel() {}
  }), {
    headers: {
      'content-type': 'audio/mpeg'
    }
  }), new Response(null, {
    status: 302,
    headers: {
      location: 'https://127.0.0.1/a.mp3'
    }
  })]) {
    const output = res();
    await handlePlayback(req(), output, new URL('https://home.example.test/api/music/url'), {
      authorize,
      fetcher: async () => response
    });
    assert.equal(output.status, 502);
    assert.equal(output.data.url, undefined);
  }
});
