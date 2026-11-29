export type PlaybackHealth = { ok: boolean; ms: number; checkedAt: number; duration?: number };
const memory = new Map<string, PlaybackHealth>();
export function rememberPlaybackHealth(url: string, result: PlaybackHealth) {
  memory.set(url, result);
  while (memory.size > 300) memory.delete(memory.keys().next().value as string);
  try { sessionStorage.setItem('pig-playback-health', JSON.stringify(Array.from(memory))); } catch { /* quota/private mode */ }
}
export function knownPlaybackHealth(url: string) {
  if (!memory.size) {
    try { for (const [key, value] of JSON.parse(sessionStorage.getItem('pig-playback-health') || '[]')) memory.set(key, value); } catch { /* optional cache */ }
  }
  const result = memory.get(url);
  return result && Date.now() - result.checkedAt < (result.ok ? 10 * 60000 : 30000) ? result : undefined;
}
export function forgetFailedPlaybackHealth(url: string) {
  if (knownPlaybackHealth(url)?.ok === false) {
    memory.delete(url);
    try { sessionStorage.setItem('pig-playback-health', JSON.stringify(Array.from(memory))); } catch { /* private mode */ }
  }
}
function directUrl(value: string, base?: string) {
  const url = new URL(value, base);
  if (url.protocol !== 'https:' || url.username || url.password || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/.test(url.hostname) || /(?:^|\.)shizixi\.cn$/.test(url.hostname)) throw new Error('Not a direct public media URL');
  return url.href;
}
async function sample(url: string, signal: AbortSignal, limit: number) {
  const response = await fetch(directUrl(url), { signal, cache: 'no-store' });
  if (!response.ok || !response.body) { response.body?.cancel(); throw new Error('Source unavailable'); }
  directUrl(response.url);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (size < limit) {
      const { value, done } = await reader.read();
      if (done) break;
      const part = value.subarray(0, limit - size); chunks.push(part); size += part.length;
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return { bytes, url: response.url };
}
/** Runs only on the viewer's device. No stream bytes pass through our server. */
export async function checkPlayback(url: string, signal?: AbortSignal, measureDuration = false): Promise<PlaybackHealth> {
  const cached = knownPlaybackHealth(url);
  if (cached && (!measureDuration || !cached.ok || cached.duration !== undefined)) return cached;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, measureDuration ? 12000 : 8000); const started = performance.now();
  let ok = false;
  let duration: number | undefined;
  try {
    let next = directUrl(url);
    for (let depth = 0; depth < 4; depth++) {
      const part = await sample(next, controller.signal, measureDuration && (depth || /\.m3u8(?:[?#]|$)/i.test(next)) ? 1048576 : depth ? 64000 : 128000);
      const text = new TextDecoder().decode(part.bytes);
      if (!text.trimStart().startsWith('#EXTM3U')) {
        if (part.bytes.length < 188 || /^\s*(?:<!|<html|\{)/i.test(text)) throw new Error('Not media');
        ok = true; break;
      }
      const lines = text.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
      if (!lines.length) throw new Error('Empty manifest');
      next = directUrl(lines[0], part.url);
      if (!text.includes('#EXT-X-STREAM-INF')) {
        if (measureDuration && text.includes('#EXT-X-ENDLIST')) {
          duration = Array.from(text.matchAll(/^#EXTINF:([\d.]+)/gm), m => Number(m[1]))
            .reduce((total, seconds) => total + seconds, 0);
        }
        // Only the key and init segment active at the first media segment are needed.
        const prefix = text.slice(0, text.indexOf(lines[0]));
        const required = new Map<string, string>();
        for (const tag of Array.from(prefix.matchAll(/^#EXT-X-(KEY|MAP):([^\r\n]*)/gm))) {
          const uri = /URI="([^"]+)"/.exec(tag[2])?.[1];
          if (uri) required.set(tag[1], uri);
          else required.delete(tag[1]);
        }
        for (const uri of Array.from(new Set(Array.from(required.values())))) await sample(directUrl(uri, part.url), controller.signal, 4096);
        const media = await sample(next, controller.signal, 64000);
        const head = new TextDecoder().decode(media.bytes.subarray(0, 100));
        ok = media.bytes.length >= 188 && !/^\s*(?:<!|<html|\{)/i.test(head);
        break;
      }
    }
  } catch { /* Failed candidates stay out of the search cards. */ }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  const result = { ok, duration, ms: Math.round(performance.now() - started), checkedAt: Date.now() };
  if (!signal?.aborted) rememberPlaybackHealth(url, result);
  return result;
}

/** Probe at most three candidates on the viewer's connection. A miss frees a slot immediately. */
export function firstPlayable<T>(
  candidates: readonly T[],
  probe: (candidate: T, signal: AbortSignal) => Promise<boolean>,
  signal?: AbortSignal,
): Promise<T | undefined> {
  if (!candidates.length || signal?.aborted) return Promise.resolve(undefined);
  const controller = new AbortController();
  let next = 0;
  let remaining = candidates.length;

  return new Promise(resolve => {
    const cancel = () => finish(undefined);
    function finish(candidate: T | undefined) {
      if (controller.signal.aborted) return;
      signal?.removeEventListener('abort', cancel);
      controller.abort();
      resolve(candidate);
    }

    async function worker() {
      while (!controller.signal.aborted && next < candidates.length) {
        const candidate = candidates[next++];
        let playable = false;
        try {
          playable = await probe(candidate, controller.signal);
        } catch {
          // A network failure on this candidate still leaves the others available.
        }
        if (controller.signal.aborted) return;
        if (playable) return finish(candidate);
        if (--remaining === 0) return finish(undefined);
      }
    }

    signal?.addEventListener('abort', cancel, { once: true });
    for (let slot = 0; slot < Math.min(3, candidates.length); slot++) void worker();
  });
}
