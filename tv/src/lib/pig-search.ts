import { SearchResult } from './types';

export type FilmGroup = { key: string; title: string; year: string; kind: string; sources: SearchResult[] };
export function filmTitle(title: string) {
  return title.normalize('NFKC').replace(/\s+/g, '').replace(/[（(](?:国语版?|普通话|原声版?|高清|HD|中字)[）)]/gi, '')
    .replace(/(?:第一季|第1季|Season1)$/i, '').replace(/(?:19|20)\d{2}$/, '').toLowerCase();
}
export function filmKind(row: SearchResult) {
  if (/片|电影/.test(row.type_name || '')) return 'movie';
  return /剧|连续|电视|动漫/.test(row.type_name || '') || row.episodes.length > 1 ? 'tv' : 'movie';
}
export function groupFilms(results: SearchResult[]): FilmGroup[] {
  const groups: FilmGroup[] = [];
  const sorted = [...results].sort((a, b) => Number(!!b.douban_id) - Number(!!a.douban_id) || (b.weight || 0) - (a.weight || 0));
  const seen = new Set<string>();
  for (const row of sorted) {
    const signature = row.source + ':' + row.id;
    if (seen.has(signature) || !row.episodes?.length) continue;
    seen.add(signature);
    const name = filmTitle(row.title), kind = filmKind(row);
    const sameId = row.douban_id && groups.find(g => g.kind === kind && g.sources.some(s => s.douban_id === row.douban_id) && (filmTitle(g.title).startsWith(name) || name.startsWith(filmTitle(g.title))));
    const matching = groups.filter(g => g.kind === kind && g.sources.some(s => filmTitle(s.title) === name && (s.year === row.year || !/^\d{4}$/.test(row.year))));
    const group = sameId || (matching.length === 1 ? matching[0] : undefined);
    if (group) group.sources.push(row);
    else groups.push({ key: signature, title: row.title, year: row.year, kind, sources: [row] });
  }
  for (const group of groups) {
    group.sources.sort((a, b) => (b.weight || 0) - (a.weight || 0));
    // Most common year avoids a single mistyped CMS year becoming the card label.
    const years = new Map<string, number>();
    for (const s of group.sources) if (/^\d{4}$/.test(s.year)) years.set(s.year, (years.get(s.year) || 0) + 1);
    group.year = Array.from(years).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  }
  return groups;
}

// Some catalogues index a season only under the series name, others only under its full title.
export function catalogSearchTerms(query: string): string[] {
  const title = query.trim();
  const series = title.replace(/\s*第[零〇一二两三四五六七八九十百0-9]+季$/, '').trim();
  return series && series !== title ? [title, series] : [title];
}

export async function searchCatalog(query: string, load: (term: string) => Promise<SearchResult[]>): Promise<SearchResult[]> {
  const terms = catalogSearchTerms(query);
  if (terms.length === 1) return load(terms[0]);
  const results = await Promise.allSettled(terms.map(load));
  const bySource = new Map<string, SearchResult>();
  const requested = filmTitle(query);
  let succeeded = false;
  results.forEach((result, i) => {
    if (result.status !== 'fulfilled') return;
    succeeded = true;
    for (const row of result.value) {
      if (i > 0 && filmTitle(row.title) !== requested) continue;
      const key = JSON.stringify([row.source, row.id]);
      if (!bySource.has(key)) bySource.set(key, row);
    }
  });
  if (!succeeded) throw new Error('搜索暂时没有响应，请稍后重试');
  return Array.from(bySource.values());
}
