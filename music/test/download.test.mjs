import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAudioFile, audioFilename } from '../music/download.mjs';
test('music download fetches CDN in the client with no cookies and produces an MP3 blob', async () => {
  let options;
  const data = new Uint8Array(4096);
  data.set([73, 68, 51]);
  const blob = await fetchAudioFile('https://cdn.example/song.mp3', {
    fetcher: async (url, init) => {
      options = init;
      return new Response(data, {
        headers: {
          'content-type': 'audio/mpeg',
          'content-length': '4096'
        }
      });
    }
  });
  assert.equal(blob.size, 4096);
  assert.equal(blob.type, 'audio/mpeg');
  assert.equal(options.credentials, 'omit');
  assert.equal(audioFilename({
    name: 'a/b',
    singer: 'c'
  }), 'a_b - c.mp3');
});
test('download cannot use our servers as a media relay', async () => {
  for (const url of ['https://127.0.0.1/api/proxy?url=x', 'https://192.168.1.10/a', 'http://cdn.example/song.mp3']) await assert.rejects(fetchAudioFile(url, {
    fetcher: () => {
      throw Error('must not fetch');
    }
  }), /直连/);
});
test('error pages and oversized responses are cancelled, never saved as audio', async () => {
  await assert.rejects(fetchAudioFile('https://cdn.example/song.mp3', {
    fetcher: async () => new Response('<html>login</html>', {
      headers: {
        'content-type': 'text/html'
      }
    })
  }), /不可用/);
  await assert.rejects(fetchAudioFile('https://cdn.example/song.mp3', {
    maxBytes: 1024,
    fetcher: async () => new Response(new Uint8Array(2048))
  }), /文件较大/);
});
