import { mkdir, readFile, rename, writeFile } from 'fs/promises';
import path from 'path';
import { fetchDoubanData } from './douban';
import { CatalogItem, catalogBoards } from './pig-catalog';
import { catalogCover } from './pig-cover.server';

type Page = { items: CatalogItem[]; hasMore: boolean; updatedAt: string; stale?: boolean };
const pending = new Map<string, Promise<Page>>();
const backoff = new Map<string, number>();
const root = path.dirname(process.env.HOME_CACHE_FILE || '/var/lib/moontvplus/home-cache.json');
export async function catalogPage(key: string, page: number): Promise<Page> {
  const board = catalogBoards.find(b => b.key === key);
  if (!board || !Number.isInteger(page) || page < 1 || page > 20) throw new Error('Invalid catalog page');
  const id = `${key}-${page}`, file = path.join(root, 'catalog', id + '.json');
  let cached: Page | undefined;
  try { cached = JSON.parse(await readFile(file, 'utf8')); } catch { /* first visit */ }
  if (cached && Date.now() - Date.parse(cached.updatedAt) < 6 * 3600000) return cached;
  if ((backoff.get(id) || 0) > Date.now()) {
    if (cached) return { ...cached, stale: true };
    throw new Error('Catalog temporarily unavailable');
  }
  const existing = pending.get(id); if (existing) return existing;
  const job = (async () => {
    try {
      const params = new URLSearchParams({ type: board.type, tag: board.tag, sort: board.sort, page_limit: '30', page_start: String((page - 1) * 30) });
      const data = await fetchDoubanData<{ subjects: Array<{ id: string; title: string; cover: string; rate: string }> }>('https://movie.douban.com/j/search_subjects?' + params);
      if (!Array.isArray(data.subjects)) throw new Error('Invalid catalog response');
      const items: CatalogItem[] = await Promise.all(data.subjects.map(async row => {
        const cover = await catalogCover(row.cover || '');
        return { id: String(row.id), title: row.title, cover, rate: String(row.rate || '') };
      }));
      const result = { items, hasMore: items.length === 30 && page < 20, updatedAt: new Date().toISOString() };
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file + '.tmp', JSON.stringify(result)); await rename(file + '.tmp', file);
      return result;
    } catch (err) {
      backoff.set(id, Date.now() + 60000);
      if (cached) return { ...cached, stale: true };
      throw err;
    } finally { pending.delete(id); }
  })();
  pending.set(id, job); return job;
}

/** The initial browse document reads only the scheduled local snapshot. */
export async function firstCatalogPage(key: string): Promise<Page | undefined> {
  if (!catalogBoards.some(board => board.key === key)) return;
  try {
    const page: Page = JSON.parse(await readFile(path.join(root, 'catalog', key + '-1.json'), 'utf8'));
    if (Array.isArray(page.items) && page.items.length) return await withPublishedPosters(page);
  } catch { /* A new installation can populate this board through the existing API. */ }
}

export async function withPublishedPosters(page: Page): Promise<Page> {
  try {
    const index: Record<string, string> = JSON.parse(await readFile(path.join(root, 'catalog-posters.json'), 'utf8'));
    return {...page, items: page.items.map(item => ({...item, cover: index[item.cover] || item.cover}))};
  } catch { return page; }
}
