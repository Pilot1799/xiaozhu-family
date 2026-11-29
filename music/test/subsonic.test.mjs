process.env.MUSIC_LIBRARY_DB=':memory:';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
process.env.TING_ACCESS_TOKEN = 'test-only-service-token-32-characters';
const central = createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({
    active: JSON.parse(body).username !== 'disabled'
  }));
});
await new Promise(resolve => central.listen(0, '127.0.0.1', resolve));
process.env.HAPPY_INTERNAL_URL = 'http://127.0.0.1:' + central.address().port;
const {
  handleSubsonic
} = await import('../subsonic.mjs');
const ok = () => Response.json({
  'subsonic-response': {
    status: 'ok'
  }
});
function request(user, method) {
  return {
    req: Object.assign(Readable.from([]), {
      method: 'GET',
      headers: {
        host: 'media.example.test'
      },
      socket: {
        remoteAddress: '127.0.0.1'
      }
    }),
    url: new URL('https://media.example.test/rest/' + method + '.view?' + new URLSearchParams({
      u: user,
      p: 'test-only',
      f: 'json'
    }))
  };
}
function response() {
  return {
    status: 0,
    headers: {},
    data: '',
    writeHead(s, h) {
      this.status = s;
      this.headers = h;
    },
    end(d) {
      this.data = String(d || '');
    }
  };
}
test('native account failures cannot reach playlist mutations', async () => {
  const {
      req,
      url
    } = request('bad', 'createPlaylist'),
    res = response();
  let calls = 0;
  await handleSubsonic(req, res, url, async () => {
    calls++;
    return Response.json({
      'subsonic-response': {
        status: 'failed'
      }
    });
  });
  assert.equal(calls, 1);
  assert.match(res.data, /账号或密码不正确/);
});
test('disabled accounts stop authenticated native requests', async () => {
  const {
      req,
      url
    } = request('disabled', 'getPlaylists'),
    res = response();
  let calls = 0;
  await handleSubsonic(req, res, url, async () => {
    calls++;
    return ok();
  });
  assert.equal(calls, 1);
  assert.match(res.data, /账号已停用或登录已失效/);
});
test('native downloads resolve as direct MP3 streams without backend download jobs', async () => {
  const {
      req,
      url
    } = request('allowed', 'download'),
    res = response();
  let sent;
  await handleSubsonic(req, res, url, async endpoint => {
    if (endpoint.includes('/ping.')) return ok();
    sent = new URL(endpoint);
    return new Response(null, {
      status: 302,
      headers: {
        Location: 'https://cdn.example/song.mp3'
      }
    });
  });
  assert.equal(sent.pathname, '/rest/stream.view');
  assert.equal(sent.searchParams.get('format'), 'mp3');
  assert.equal(sent.searchParams.get('maxBitRate'), '320');
  assert.equal(res.status, 302);
  assert.equal(res.headers.Location, 'https://cdn.example/song.mp3');
});
test('gateway cancels audio response and never returns its bytes', async () => {
  const {
      req,
      url
    } = request('allowed', 'stream'),
    res = response();
  let cancelled = false;
  await handleSubsonic(req, res, url, async endpoint => endpoint.includes('/ping.') ? ok() : new Response(new ReadableStream({
    cancel() {
      cancelled = true;
    }
  }), {
    headers: {
      'Content-Type': 'audio/mpeg'
    }
  }));
  assert.equal(cancelled, true);
  assert.match(res.data, /需要中转/);
});
test('large valid image/jpg covers use JPEG and are reused after authentication', async () => {
  const {
    req,
    url
  } = request('allowed', 'getCoverArt');
  url.searchParams.set('id', 'test-jpg');
  let calls = 0;
  const bytes = Buffer.alloc(400000);
  bytes.set([255, 216, 255]);
  const fetcher = async endpoint => {
    if (endpoint.includes('/ping.')) return ok();
    calls++;
    return new Response(bytes, {
      headers: {
        'Content-Type': 'image/jpg'
      }
    });
  };
  const first = response();
  await handleSubsonic(req, first, url, fetcher);
  assert.equal(first.headers['Content-Type'], 'image/jpeg');
  assert.equal(first.headers['X-Pig-Artwork'], 'source');
  assert.equal(first.headers['Content-Length'], 400000);
  const second = response();
  await handleSubsonic(req, second, url, fetcher);
  assert.equal(calls, 1);
  assert.equal(second.headers['X-Pig-Artwork'], 'source');
});
test('a failed or non-raster cover returns a short-lived own-brand PNG', async () => {
  const {
    req,
    url
  } = request('allowed', 'getCoverArt');
  url.searchParams.set('id', 'test-bad-cover');
  const res = response();
  await handleSubsonic(req, res, url, async endpoint => endpoint.includes('/ping.') ? ok() : new Response('<svg/>', {
    headers: {
      'Content-Type': 'image/svg+xml'
    }
  }));
  assert.equal(res.headers['Content-Type'], 'image/png');
  assert.equal(res.headers['X-Pig-Artwork'], 'placeholder');
  assert.equal(res.headers['Cache-Control'], 'private, max-age=60');
});
test.after(() => new Promise(resolve => central.close(resolve)));
test('native gateway quota rejects overflow without forwarding createPlaylist', async () => {
  const {
      req,
      url
    } = request('allowed', 'createPlaylist'),
    res = response();
  let writes = 0;
  await handleSubsonic(req, res, url, async endpoint => {
    const path = new URL(endpoint).pathname;
    if (path.includes('/ping.')) return ok();
    if (path.includes('/getPlaylists.')) return Response.json({
      'subsonic-response': {
        status: 'ok',
        playlists: {
          playlist: Array.from({
            length: 30
          }, (_, i) => ({
            id: i === 0 ? 'default' : i === 1 ? 'love' : 'mine' + i,
            songCount: 0
          }))
        }
      }
    });
    writes++;
    return ok();
  });
  assert.equal(writes, 0);
  assert.match(res.data, /最多 30/);
  assert.equal(JSON.parse(res.data)['subsonic-response'].status, 'failed');
});
test('native XML clients receive an explicit cap error', async () => {
  const {
      req,
      url
    } = request('allowed', 'savePlayQueue'),
    res = response();
  url.searchParams.set('f', 'xml');
  url.searchParams.set('id', Array.from({
    length: 1001
  }, (_, i) => 's' + i).join(','));
  await handleSubsonic(req, res, url, async endpoint => {
    assert.match(endpoint, /ping/);
    return ok();
  });
  assert.match(res.data, /status="failed"/);
  assert.match(res.data, /最多 1000/);
});
