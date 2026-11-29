import { createHash } from 'crypto';
import { mkdir, readFile, stat, writeFile, rename } from 'fs/promises';
import path from 'path';
const root = path.join(path.dirname(process.env.HOME_CACHE_FILE || '/var/lib/moontvplus/home-cache.json'), 'covers');
const pending = new Map<string, Promise<Buffer>>();
function allowed(url: string) {
  try { const u = new URL(url); return u.protocol === 'https:' && u.hostname.endsWith('.doubanio.com') && !u.username && !u.password && !u.port; } catch { return false; }
}
/** Only catalog metadata can register an image; public callers supply a hash, never a URL. */
export async function catalogCover(url: string) {
  if (!allowed(url)) return url;
  const id = createHash('sha256').update(url).digest('hex');
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, id + '.url'), url);
  return '/api/home-cover?id=' + id;
}
export async function readCatalogCover(id: string): Promise<Buffer> {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid cover');
  const file = path.join(root, id + '.jpg');
  let old: Buffer | undefined;
  try { old = await readFile(file); if (old.length > 300000) old = undefined; else if (Date.now() - (await stat(file)).mtimeMs < 7 * 86400000) return old; } catch { /* first request */ }
  const existing = pending.get(id); if (existing) return existing;
  const job = (async () => {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const url = await readFile(path.join(root, id + '.url'), 'utf8');
      if (!allowed(url) || createHash('sha256').update(url).digest('hex') !== id) throw new Error('Invalid cover');
      const response = await fetch(url, { signal: controller.signal, redirect: 'error', headers: { 'Referer': 'https://movie.douban.com/', 'User-Agent': 'Mozilla/5.0' } });
      if (!response.ok || !response.body) throw new Error('Cover unavailable');
      const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
      try { while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > 300000) throw new Error('Cover too large'); chunks.push(part.value); } } finally { await reader.cancel().catch(() => {}); }
      const data = Buffer.concat(chunks);
      if (data[0] !== 255 || data[1] !== 216 || data[2] !== 255) throw new Error('Not a JPEG');
      await writeFile(file + '.tmp', data); await rename(file + '.tmp', file); return data;
    } catch (err) { if (old) return old; throw err; }
    finally { clearTimeout(timer); pending.delete(id); }
  })();
  pending.set(id, job); return job;
}
