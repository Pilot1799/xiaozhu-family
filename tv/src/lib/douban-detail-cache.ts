import { fetchDoubanData } from './douban';
import { catalogCover } from './pig-cover.server';

type Detail = { id: string; title: string; [key: string]: unknown };
const cache = new Map<string, { data?: Detail; freshUntil: number; staleUntil: number; retryAt: number }>();
const pending = new Map<string, Promise<Detail>>();

/** Public metadata only; bounded memory, coalesced requests, last-good fallback. */
export async function getCachedDoubanDetail(id: string): Promise<Detail> {
  const now = Date.now();
  const entry = cache.get(id);
  if (entry?.data && entry.freshUntil > now) return entry.data;
  if (entry && entry.retryAt > now) {
    if (entry.data && entry.staleUntil > now) return entry.data;
    throw new Error('Detail temporarily unavailable');
  }
  const existing = pending.get(id);
  if (existing) return existing;
  const request = (async () => {
    try {
      const data = await fetchDoubanData<Detail>(`https://m.douban.com/rexxar/api/v2/subject/${id}`);
      if (!data?.title) throw new Error('Invalid detail response');
      const pic = data.pic as { large?: string; normal?: string } | undefined;
      if (pic?.large) {
        try { data.pic = { ...pic, large: await catalogCover(pic.large) }; } catch { /* metadata still works when the image cache is unavailable */ }
      }
      cache.delete(id);
      cache.set(id, { data, freshUntil: Date.now() + 6 * 3600000, staleUntil: Date.now() + 7 * 86400000, retryAt: 0 });
      return data;
    } catch (error) {
      cache.set(id, { data: entry?.data, freshUntil: 0, staleUntil: entry?.staleUntil || 0, retryAt: Date.now() + 60000 });
      if (entry?.data && entry.staleUntil > Date.now()) return entry.data;
      throw error;
    } finally {
      pending.delete(id);
      while (cache.size > 256) cache.delete(cache.keys().next().value as string);
    }
  })();
  pending.set(id, request);
  return request;
}
