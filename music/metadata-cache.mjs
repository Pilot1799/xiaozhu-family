// Public ranking/playlist metadata only. Never cache accounts or resolved media URLs.
export function createMetadataCache({
  maxBytes = 8 * 1024 * 1024,
  clock = Date.now
} = {}) {
  const entries = new Map();
  let bytes = 0;
  const eligible = (method, path) => method === 'GET' && /^\/api\/music\/(leaderboard|songList)\//.test(path);
  return {
    get(method, key) {
      if (!eligible(method, key)) return null;
      const row = entries.get(key);
      if (!row) return null;
      if (row.until < clock()) {
        entries.delete(key);
        bytes -= row.bytes;
        return null;
      }
      return row.value;
    },
    set(method, key, value) {
      if (!eligible(method, key) || value?.error) return;
      const size = Buffer.byteLength(JSON.stringify(value));
      if (size > maxBytes) return;
      const old = entries.get(key);
      if (old) {
        bytes -= old.bytes;
        entries.delete(key);
      }
      entries.set(key, {
        value,
        bytes: size,
        until: clock() + 10 * 60 * 1000
      });
      bytes += size;
      while (bytes > maxBytes || entries.size > 64) {
        const first = entries.keys().next().value;
        bytes -= entries.get(first).bytes;
        entries.delete(first);
      }
    }
  };
}
